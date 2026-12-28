//! Authenticate the local list of installer-managed releases with the Windows
//! user profile. The online catalogue is accepted only from Cerudew over HTTPS.
use super::{check_components, error, fs, Path, Release, RECEIPT};
use std::io::{Read, Write};
use windows::Win32::{
    Foundation::{LocalFree, HLOCAL},
    Security::Cryptography::*,
};

fn protect(data: &mut [u8], seal: bool) -> Result<Vec<u8>, String> {
    let input = CRYPT_INTEGER_BLOB {
        cbData: data.len().try_into().map_err(error)?,
        pbData: data.as_mut_ptr(),
    };
    let mut output = CRYPT_INTEGER_BLOB::default();
    // SAFETY: DPAPI borrows the input until return and allocates a single
    // LocalAlloc buffer. Copy its bytes and release it with LocalFree.
    unsafe {
        if seal {
            CryptProtectData(
                &input,
                None,
                None,
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        } else {
            CryptUnprotectData(
                &input,
                None,
                None,
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        }
        .map_err(error)?;
        if output.pbData.is_null() {
            return Err("invalid_receipt".into());
        }
        let bytes = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        let _ = LocalFree(Some(HLOCAL(output.pbData.cast())));
        Ok(bytes)
    }
}

pub(super) fn read(dir: &Path) -> Option<Vec<Release>> {
    let path = dir.join(RECEIPT);
    check_components(&path, false).ok()?;
    let mut bytes = Vec::new();
    fs::File::open(path)
        .ok()?
        .take(8193)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.len() > 8192 {
        return None;
    }
    let entries: Vec<Release> = serde_json::from_slice(&protect(&mut bytes, false).ok()?).ok()?;
    (!entries.is_empty() && entries.len() <= 2 && entries.iter().all(Release::valid))
        .then_some(entries)
}

/// The list covers both the old and staged hashes until the atomic swap.
/// Interruption at either boundary leaves the installed bytes recognizable.
pub(super) fn write(dir: &Path, entries: &[Release]) -> Result<(), String> {
    let dest = dir.join(RECEIPT);
    check_components(&dest, true)?;
    let bytes = protect(&mut serde_json::to_vec(entries).map_err(error)?, true)?;
    let mut tmp = tempfile::NamedTempFile::new_in(dir).map_err(error)?;
    tmp.write_all(&bytes).map_err(error)?;
    tmp.as_file().sync_all().map_err(error)?;
    tmp.persist(dest).map_err(error)?;
    Ok(())
}
