//! cerudew-edit v1 is a ZIP with known member names. No extraction to disk,
//! external references or executable content. Paths, objects, source bytes and
//! model masks are interned independently across undo/redo checkpoints.
use cerudew_contract::image_edit::{ImageSettings, ImageStyle, ImageTool};
use cerudew_core::image_edit::{self as edit, Document, Mask, Matrix, Object, Point, Scene};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    io::{Cursor, Read, Write},
    sync::Arc,
};
use zip::{write::SimpleFileOptions, CompressionMethod, ZipArchive, ZipWriter};

pub const MAX_ARCHIVE: usize = 384 * 1024 * 1024;
const MAX_DATA: usize = 80 * 1024 * 1024;
const MAX_JSON: usize = 32 * 1024 * 1024;
#[derive(Serialize, Deserialize)]
struct Manifest {
    version: u32,
    output_sha256: String,
    original_sha256: String,
    cursor: usize,
    states: Vec<State>,
    objects: Vec<Item>,
    paths: Vec<u32>,
    masks: Vec<(u32, u32)>,
}
#[derive(Serialize, Deserialize)]
struct State {
    settings: ImageSettings,
    objects: Vec<usize>,
    brushes: Vec<usize>,
    mask: Option<usize>,
}
#[derive(Serialize, Deserialize)]
struct Item {
    id: u32,
    kind: ImageTool,
    matrix: [f32; 6],
    #[serde(default, skip_serializing_if = "Option::is_none")]
    path_matrix: Option<[f32; 6]>,
    size: (f32, f32),
    path: usize,
    style: ImageStyle,
    text: String,
    locked: bool,
    visible: bool,
}

pub fn digest(data: &[u8]) -> String {
    format!("{:x}", Sha256::digest(data))
}
pub fn pack(doc: &Document, original: &[u8], output: &[u8]) -> Result<Vec<u8>, String> {
    let mut objects = HashMap::new();
    let mut paths = HashMap::new();
    let mut masks = HashMap::new();
    let mut bytes = vec![];
    let mut pixels = vec![];
    let mut meta = Manifest {
        version: 1,
        output_sha256: digest(output),
        original_sha256: digest(original),
        cursor: doc.cursor(),
        states: vec![],
        objects: vec![],
        paths: vec![],
        masks: vec![],
    };
    for s in doc.steps() {
        let mut items = |v: &[Arc<Object>]| -> Vec<usize> {
            v.iter()
                .map(|o| {
                    *objects.entry(Arc::as_ptr(o)).or_insert_with(|| {
                        let path = *paths.entry(Arc::as_ptr(&o.points)).or_insert_with(|| {
                            for p in o.points.iter() {
                                for n in [p.x, p.y, p.pressure] {
                                    bytes.extend_from_slice(&n.to_le_bytes());
                                }
                            }
                            meta.paths.push(o.points.len() as u32);
                            meta.paths.len() - 1
                        });
                        meta.objects.push(Item {
                            id: o.id,
                            kind: o.kind.into(),
                            matrix: o.placement.0,
                            path_matrix: (o.path_matrix != Matrix::ID).then_some(o.path_matrix.0),
                            size: o.size,
                            path,
                            style: o.style.clone().into(),
                            text: o.text.clone(),
                            locked: o.locked,
                            visible: o.visible,
                        });
                        meta.objects.len() - 1
                    })
                })
                .collect()
        };
        let mask = s.mask.as_ref().map(|m| {
            *masks.entry(Arc::as_ptr(m)).or_insert_with(|| {
                pixels.extend_from_slice(&m.pixels);
                meta.masks.push((m.width, m.height));
                meta.masks.len() - 1
            })
        });
        meta.states.push(State {
            settings: s.settings.into(),
            objects: items(&s.objects),
            brushes: items(&s.brushes),
            mask,
        });
        if bytes.len() > MAX_DATA || pixels.len() > MAX_DATA * 2 {
            return Err("history_too_large".into());
        }
    }
    let json = serde_json::to_vec(&meta).map_err(|e| e.to_string())?;
    if json.len() > MAX_JSON || original.len() > super::MAX_ORIGINAL {
        return Err("history_too_large".into());
    }
    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
    let raw = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    let compressed = raw.compression_method(CompressionMethod::Deflated);
    for (name, data, opts) in [
        ("manifest.json", json.as_slice(), compressed),
        ("original", original, raw),
        ("points.bin", &bytes, compressed),
        ("masks.bin", &pixels, compressed),
    ] {
        zip.start_file(name, opts).map_err(|e| e.to_string())?;
        zip.write_all(data).map_err(|e| e.to_string())?;
    }
    let data = zip.finish().map_err(|e| e.to_string())?.into_inner();
    if data.len() > MAX_ARCHIVE {
        return Err("history_too_large".into());
    }
    Ok(data)
}

fn read(zip: &mut ZipArchive<Cursor<&[u8]>>, name: &str, limit: usize) -> edit::Result<Vec<u8>> {
    let file = zip.by_name(name).map_err(|_| "invalid_sidecar")?;
    let size = file.size();
    if size > limit as u64 {
        return Err("invalid_sidecar");
    }
    let mut data = Vec::new();
    file.take(size + 1)
        .read_to_end(&mut data)
        .map_err(|_| "invalid_sidecar")?;
    if data.len() != size as usize {
        return Err("invalid_sidecar");
    }
    Ok(data)
}

pub struct Restored {
    pub original: Vec<u8>,
    pub document: Document,
    pub raster: image::RgbaImage,
}
pub fn unpack(bytes: &[u8], output: &[u8]) -> edit::Result<Restored> {
    if bytes.len() > MAX_ARCHIVE {
        return Err("invalid_sidecar");
    }
    let mut zip = ZipArchive::new(Cursor::new(bytes)).map_err(|_| "invalid_sidecar")?;
    if zip.len() != 4 {
        return Err("invalid_sidecar");
    }
    let json = read(&mut zip, "manifest.json", MAX_JSON)?;
    let m: Manifest = serde_json::from_slice(&json).map_err(|_| "invalid_sidecar")?;
    if m.version != 1 {
        return Err("sidecar_version");
    }
    if digest(output) != m.output_sha256 {
        return Err("sidecar_mismatch");
    }
    if m.states.len() > edit::HISTORY_LIMIT + 1
        || m.objects.len() > edit::MAX_OBJECTS + edit::HISTORY_LIMIT
        || m.masks.len() > edit::HISTORY_LIMIT + 1
        || m.paths.len() > m.objects.len()
    {
        return Err("invalid_sidecar");
    }
    let original = read(&mut zip, "original", super::MAX_ORIGINAL)?;
    if digest(&original) != m.original_sha256 {
        return Err("invalid_sidecar");
    }
    let path_data = read(&mut zip, "points.bin", MAX_DATA)?;
    let mut values = path_data
        .chunks_exact(4)
        .map(|c| f32::from_le_bytes(c.try_into().unwrap()));
    let mut paths = vec![];
    for n in m.paths {
        if n as usize > edit::MAX_POINTS || 3 * n as usize > values.len() {
            return Err("invalid_sidecar");
        }
        let mut points = Vec::with_capacity(n as usize);
        for _ in 0..n {
            points.push(Point {
                x: values.next().unwrap(),
                y: values.next().unwrap(),
                pressure: values.next().unwrap(),
            });
        }
        paths.push(Arc::new(points));
    }
    if values.len() != 0 || !path_data.len().is_multiple_of(4) {
        return Err("invalid_sidecar");
    }
    let mut objects = vec![];
    for o in m.objects {
        let obj = Object {
            id: o.id,
            kind: o.kind.into(),
            size: o.size,
            placement: Matrix(o.matrix),
            path_matrix: o.path_matrix.map_or(Matrix::ID, Matrix),
            points: paths.get(o.path).ok_or("invalid_sidecar")?.clone(),
            style: o.style.into(),
            text: o.text,
            locked: o.locked,
            visible: o.visible,
        };
        obj.check()?;
        objects.push(Arc::new(obj));
    }
    let mask_data = read(&mut zip, "masks.bin", MAX_DATA * 2)?;
    let mut r = mask_data.as_slice();
    let mut masks = vec![];
    for (width, height) in m.masks {
        if width > 4096 || height > 4096 {
            return Err("invalid_mask");
        }
        let (pixels, rest) = r
            .split_at_checked((width * height) as usize)
            .ok_or("invalid_mask")?;
        r = rest;
        masks.push(Arc::new(Mask {
            width,
            height,
            pixels: pixels.to_vec(),
        }));
    }
    if !r.is_empty() {
        return Err("invalid_mask");
    }
    let mut scenes = vec![];
    let mut used = HashSet::new();
    for s in m.states {
        let mut list = |indices: Vec<usize>| -> edit::Result<Vec<_>> {
            if indices.len() > edit::MAX_OBJECTS {
                return Err("invalid_sidecar");
            }
            indices
                .into_iter()
                .map(|i| {
                    used.insert(i);
                    objects.get(i).cloned().ok_or("invalid_sidecar")
                })
                .collect()
        };
        scenes.push(Scene {
            objects: list(s.objects)?,
            brushes: list(s.brushes)?,
            settings: s.settings.into(),
            mask: s
                .mask
                .map(|i| masks.get(i).cloned().ok_or("invalid_mask"))
                .transpose()?,
        });
    }
    if used.len() != objects.len() {
        return Err("invalid_sidecar");
    }
    let raster = super::decode(&original).map_err(|_| "invalid_sidecar")?;
    let document = Document::restore(raster.dimensions(), scenes, m.cursor)?;
    Ok(Restored {
        original,
        document,
        raster,
    })
}
