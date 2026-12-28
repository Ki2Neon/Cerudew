//! The v1 family uses the same input normalization and raw logits. Only
//! immutable revisions in the approved Hugging Face repository are accepted.
use flate2::read::ZlibDecoder;
mod grid;
#[cfg(windows)]
mod winml;
use rten_tensor::NdTensor;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::Read;

pub const LITE_FILE: &str = "birefnet-lite.zlib";
pub const CATALOGUE: &str = include_str!("../models/birefnet-v1.json");
const LITE: &str = include_str!("../models/birefnet-lite.json");
const BLOCK: usize = 1024 * 1024;
pub const MAX_BYTES: u64 = 1536 * 1024 * 1024;
const INVALID: &str = "invalid_model";

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Release {
    pub generation: u32,
    pub revision: String,
    pub bytes: u64,
    pub sha256: String,
}

impl Release {
    pub fn valid(&self) -> bool {
        let hex = |s: &str, n| {
            s.len() == n
                && s.bytes()
                    .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
        };
        self.generation > 0
            && (1..=MAX_BYTES).contains(&self.bytes)
            && hex(&self.revision, 40)
            && hex(&self.sha256, 64)
    }
    pub fn url(&self) -> String {
        format!(
            "https://huggingface.co/onnx-community/BiRefNet-ONNX/resolve/{}/onnx/model.onnx",
            self.revision
        )
    }
    pub fn matches(&self, data: &[u8]) -> bool {
        self.bytes == data.len() as u64 && self.sha256 == format!("{:x}", Sha256::digest(data))
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Catalogue {
    schema: u32,
    pub models: Vec<Release>,
}
impl Catalogue {
    pub fn parse(bytes: &[u8]) -> Option<Self> {
        let list: Self = serde_json::from_slice(bytes).ok()?;
        (list.schema == 1
            && !list.models.is_empty()
            && list.models.iter().all(Release::valid)
            && list
                .models
                .windows(2)
                .all(|w| w[0].generation < w[1].generation)
            && list
                .models
                .iter()
                .map(|m| &m.sha256)
                .collect::<std::collections::HashSet<_>>()
                .len()
                == list.models.len())
        .then_some(list)
    }
    pub fn bundled() -> Self {
        Self::parse(CATALOGUE.as_bytes()).expect("validated built-in model catalogue")
    }
    /// Online lists are append-only. An older installer can recognize an
    /// updated model, but a stale site cannot replace a newer local release.
    pub fn online(bytes: &[u8]) -> Option<Self> {
        Self::parse(bytes).filter(|c| c.models.starts_with(&Self::bundled().models))
    }
    pub fn latest(&self) -> &Release {
        self.models.last().expect("non-empty catalogue")
    }
}

fn unpack(input: impl Read, spec: &Release) -> Result<Vec<u8>, String> {
    let mut decoder = ZlibDecoder::new(input);
    let mut raw = vec![0; spec.bytes as usize];
    let mut scratch = vec![0; BLOCK];
    for chunk in raw.chunks_mut(BLOCK) {
        let n = chunk.len();
        if !n.is_multiple_of(4) {
            return Err(INVALID.into());
        }
        decoder.read_exact(&mut scratch[..n]).map_err(|_| INVALID)?;
        for (i, word) in chunk.chunks_exact_mut(4).enumerate() {
            for (lane, b) in word.iter_mut().enumerate() {
                *b = scratch[lane * (n / 4) + i];
            }
        }
    }
    if decoder.read(&mut [0]).map_err(|_| INVALID)? != 0 || !spec.matches(&raw) {
        return Err(INVALID.into());
    }
    Ok(raw)
}

pub enum Model {
    Cpu(Box<rten::Model>),
    #[cfg(windows)]
    Gpu(winml::DeviceSession),
}
impl Model {
    pub fn accelerated(&self) -> bool {
        !matches!(self, Self::Cpu(_))
    }
    pub(crate) fn predict(&self, data: Vec<f32>) -> Result<Vec<f32>, String> {
        match self {
            Self::Cpu(model) => {
                let tensor = NdTensor::from_data([1, 3, 1024, 1024], data);
                let result = model
                    .run_one(tensor.into(), None)
                    .map_err(|e| format!("model_run: {e}"))?;
                let (shape, values) = result
                    .into_shape_vec::<f32, 4>()
                    .map_err(|e| format!("model_output: {e}"))?;
                if shape != [1, 1, 1024, 1024] {
                    return Err("invalid_mask".into());
                }
                Ok(values)
            }
            #[cfg(windows)]
            Self::Gpu(session) => session.run(data).map_err(|_| "gpu_run".to_owned()),
        }
    }
}
fn cpu(data: Vec<u8>) -> Result<Model, String> {
    let model = rten::Model::load(data).map_err(|e| format!("model_load: {e}"))?;
    // Revisions offered by an installer must fit the offline fallback before
    // they replace a working model. Symbolic dimensions are resolved at run time.
    for (nodes, channels) in [(model.input_ids(), 3), (model.output_ids(), 1)] {
        let [id] = nodes else {
            return Err(INVALID.into());
        };
        let info = model.node_info(*id).ok_or(INVALID)?;
        let shape = info.shape().ok_or(INVALID)?;
        let expected = [1, channels, 1024, 1024];
        if info.dtype() != Some(rten::ValueType::Tensor(rten::DataType::Float))
            || shape.len() != expected.len()
            || shape
                .iter()
                .zip(expected)
                .any(|(dim, n)| matches!(dim, rten::Dimension::Fixed(x) if *x != n))
        {
            return Err(INVALID.into());
        }
    }
    Ok(Model::Cpu(Box::new(model)))
}

/// Optimization is restricted to the reviewed exports. New online revisions
/// can still run unmodified, even before an app update knows their topology.
pub fn load(data: Vec<u8>, sha256: &str, accelerate: bool) -> Result<Model, String> {
    if matches!(
        sha256,
        "5600024376f572a557870a5eb0afb1e5961636bef4e1e22132025467d0f03333"
            | "58f621f00f5d756097615970a88a791584600dcf7c45b18a0a6267535a1ebd3c"
    ) {
        if let Some(fused) = grid::optimize(&data) {
            // Both engines accept the same fused graph. Free the original
            // weights before WinML or RTen allocates its own working copy.
            drop(data);
            #[cfg(windows)]
            let fused = if accelerate {
                match winml::DeviceSession::open(fused) {
                    Ok(session) => return Ok(Model::Gpu(session)),
                    Err(bytes) => bytes,
                }
            } else {
                fused
            };
            #[cfg(not(windows))]
            let _ = accelerate;
            return cpu(fused);
        }
    }
    cpu(data)
}

pub fn lite(input: impl Read, accelerate: bool) -> Result<Model, String> {
    let spec: Release = serde_json::from_str(LITE).expect("validated Lite metadata");
    load(unpack(input, &spec)?, &spec.sha256, accelerate)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn reversible_and_bounded_decoding() {
        let raw = [0, 1, 2, 3, 4, 5, 6, 7u8];
        let spec = Release {
            bytes: 8,
            sha256: format!("{:x}", Sha256::digest(raw)),
            ..Catalogue::bundled().latest().clone()
        };
        for data in [
            &[0, 4, 1, 5, 2, 6, 3, 7][..],
            &[0, 4, 1, 5, 2, 6, 3, 7, 9],
            &[0; 8],
            &[0; 7],
        ] {
            let mut encoder =
                flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::fast());
            encoder.write_all(data).unwrap();
            let z = encoder.finish().unwrap();
            if data.len() == 8 && data[1] == 4 {
                assert_eq!(unpack(z.as_slice(), &spec).unwrap(), raw)
            } else {
                assert!(unpack(z.as_slice(), &spec).is_err())
            }
        }
    }

    #[test]
    fn reject_unknown_schema_bad_digest_and_mutated_pins() {
        assert!(Catalogue::online(CATALOGUE.as_bytes()).is_some());
        for bad in [
            CATALOGUE.replace("schema\": 1", "schema\": 2"),
            CATALOGUE.replace("534d3", "../.."),
            CATALOGUE.replace("58f62", "58f63"),
            CATALOGUE.replace("972666916", "9999999999"),
        ] {
            assert!(Catalogue::online(bad.as_bytes()).is_none());
        }
    }
    /// Compare the original, fused CPU and optional inbox GPU paths over the
    /// exact same local photos. Keep all pixels and file paths out of the logs.
    #[test]
    #[ignore = "requires prepared models and local CERUDEW_IMAGE_FIXTURES"]
    fn compare_backends() {
        let Some(paths) = std::env::var_os("CERUDEW_IMAGE_FIXTURES") else {
            return;
        };
        // The desktop adapter runs WinML in an isolated process. Test each
        // weight set in its own process to match this lifetime.
        let Ok(selected) = std::env::var("CERUDEW_COMPARE_MODEL") else {
            for name in ["lite", "full"] {
                if name == "full" && std::env::var_os("CERUDEW_BIREFNET").is_none() {
                    continue;
                }
                assert!(std::process::Command::new(std::env::current_exe().unwrap())
                    .args([
                        "--ignored",
                        "--exact",
                        "models::tests::compare_backends",
                        "--nocapture"
                    ])
                    .env("CERUDEW_COMPARE_MODEL", name)
                    .status()
                    .unwrap()
                    .success());
            }
            return;
        };
        let mut photos = Vec::new();
        for path in std::env::split_paths(&paths) {
            photos.push(
                image::load_from_memory(&std::fs::read(path).unwrap())
                    .unwrap()
                    .to_rgba8(),
            );
        }
        assert!(!photos.is_empty());
        let mut models = vec![(
            serde_json::from_str::<Release>(LITE).unwrap(),
            std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../../src-tauri/image-models")
                .join(LITE_FILE),
            true,
        )];
        if let Some(path) = std::env::var_os("CERUDEW_BIREFNET") {
            models.push((Catalogue::bundled().latest().clone(), path.into(), false));
        }
        for (spec, path, lite) in models {
            if lite != (selected == "lite") {
                continue;
            }
            let mut reference = vec![];
            for backend in ["original", "fused", "auto"] {
                eprintln!("initializing {backend}");
                let started = std::time::Instant::now();
                let data = if lite {
                    unpack(std::fs::File::open(&path).unwrap(), &spec).unwrap()
                } else {
                    let bytes = std::fs::read(&path).unwrap();
                    assert!(spec.matches(&bytes));
                    bytes
                };
                let model = if backend == "original" {
                    cpu(data).unwrap()
                } else {
                    load(data, &spec.sha256, backend == "auto").unwrap()
                };
                eprintln!(
                    "{} {backend} init {:.3}s GPU={}",
                    if lite { "Lite" } else { "Full" },
                    started.elapsed().as_secs_f32(),
                    model.accelerated()
                );
                for (i, photo) in photos.iter().enumerate() {
                    let now = std::time::Instant::now();
                    let mask = crate::cutout::segment(photo, &model, || Ok(()))
                        .unwrap()
                        .into_raw();
                    let elapsed = now.elapsed();
                    if backend == "original" {
                        reference.push(mask.clone())
                    }
                    let differences = mask
                        .iter()
                        .zip(&reference[i])
                        .map(|(&a, &b)| a.abs_diff(b))
                        .collect::<Vec<_>>();
                    let mean = differences.iter().map(|&n| n as f64).sum::<f64>()
                        / differences.len() as f64;
                    let max = differences.iter().max().unwrap();
                    eprintln!(
                        "photo {i} inference {:.3}s mean delta {mean:.6}, max {max}",
                        elapsed.as_secs_f32()
                    );
                    assert!(
                        mean < 0.1 && *max < 16,
                        "unexpected deviation from FP32 reference"
                    );
                }
            }
        }
    }
}
