//! Delete is a recoverable OS operation. Never fall back to unlink or rmdir.
use super::{check_components, error};
use std::path::Path;

pub fn recycle(path: &Path) -> Result<(), String> {
    check_components(path, false)?;
    #[cfg(windows)]
    let result = windows_bin::send(path);
    #[cfg(not(windows))]
    let result = trash::delete(path).map_err(error);
    result.map_err(|reason| format!("trash_unavailable: {} ({reason})", path.display()))?;
    if path.try_exists().map_err(error)? {
        return Err(format!("trash_unavailable: {}", path.display()));
    }
    Ok(())
}

#[cfg(windows)]
mod windows_bin {
    use super::*;
    use windows::Win32::{
        Foundation::E_ABORT,
        Storage::FileSystem::GetVolumePathNameW,
        System::Com::{
            CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
            COINIT_APARTMENTTHREADED,
        },
        UI::Shell::*,
    };
    use windows_core::{implement, Ref, Result as WinResult, HRESULT, PCWSTR};

    // ALLOWUNDO alone permits permanent deletion on unsupported volumes.
    // Veto a permanent fallback even if the shell retries without the recycle flag.
    #[implement(IFileOperationProgressSink)]
    struct RecycleOnly;
    type Item<'a> = Ref<'a, IShellItem>;

    impl IFileOperationProgressSink_Impl for RecycleOnly_Impl {
        fn PreDeleteItem(&self, flags: u32, _: Item<'_>) -> WinResult<()> {
            if flags & TSF_DELETE_RECYCLE_IF_POSSIBLE.0 as u32 == 0 {
                return Err(E_ABORT.into());
            }
            Ok(())
        }
        fn PostDeleteItem(
            &self,
            _: u32,
            _: Item<'_>,
            result: HRESULT,
            _: Item<'_>,
        ) -> WinResult<()> {
            result.ok()
        }
        fn StartOperations(&self) -> WinResult<()> {
            Ok(())
        }
        fn FinishOperations(&self, result: HRESULT) -> WinResult<()> {
            result.ok()
        }
        fn PreRenameItem(&self, _: u32, _: Item<'_>, _: &PCWSTR) -> WinResult<()> {
            Ok(())
        }
        fn PostRenameItem(
            &self,
            _: u32,
            _: Item<'_>,
            _: &PCWSTR,
            _: HRESULT,
            _: Item<'_>,
        ) -> WinResult<()> {
            Ok(())
        }
        fn PreMoveItem(&self, _: u32, _: Item<'_>, _: Item<'_>, _: &PCWSTR) -> WinResult<()> {
            Ok(())
        }
        fn PostMoveItem(
            &self,
            _: u32,
            _: Item<'_>,
            _: Item<'_>,
            _: &PCWSTR,
            _: HRESULT,
            _: Item<'_>,
        ) -> WinResult<()> {
            Ok(())
        }
        fn PreCopyItem(&self, _: u32, _: Item<'_>, _: Item<'_>, _: &PCWSTR) -> WinResult<()> {
            Ok(())
        }
        fn PostCopyItem(
            &self,
            _: u32,
            _: Item<'_>,
            _: Item<'_>,
            _: &PCWSTR,
            _: HRESULT,
            _: Item<'_>,
        ) -> WinResult<()> {
            Ok(())
        }
        fn PreNewItem(&self, _: u32, _: Item<'_>, _: &PCWSTR) -> WinResult<()> {
            Ok(())
        }
        fn PostNewItem(
            &self,
            _: u32,
            _: Item<'_>,
            _: &PCWSTR,
            _: &PCWSTR,
            _: u32,
            _: HRESULT,
            _: Item<'_>,
        ) -> WinResult<()> {
            Ok(())
        }
        fn UpdateProgress(&self, _: u32, _: u32) -> WinResult<()> {
            Ok(())
        }
        fn ResetTimer(&self) -> WinResult<()> {
            Ok(())
        }
        fn PauseTimer(&self) -> WinResult<()> {
            Ok(())
        }
        fn ResumeTimer(&self) -> WinResult<()> {
            Ok(())
        }
    }

    pub(super) fn send(path: &Path) -> Result<(), String> {
        // A fresh STA avoids changing the apartment model of a Tauri worker.
        let path = windows_core::HSTRING::from(path);
        std::thread::Builder::new()
            .spawn(move || -> WinResult<()> {
                struct Apartment;
                impl Drop for Apartment {
                    fn drop(&mut self) {
                        // SAFETY: constructed only after a successful initialization on this thread.
                        unsafe {
                            CoUninitialize();
                        }
                    }
                }
                // SAFETY: the UTF-16 buffers are valid throughout these synchronous
                // calls, and every shell interface is released before the apartment.
                unsafe {
                    CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()?;
                    let _apartment = Apartment;
                    let mut volume = vec![0u16; 32768];
                    GetVolumePathNameW(&path, &mut volume)?;
                    let mut stats = SHQUERYRBINFO {
                        cbSize: std::mem::size_of::<SHQUERYRBINFO>() as u32,
                        ..Default::default()
                    };
                    SHQueryRecycleBinW(PCWSTR(volume.as_ptr()), &mut stats)?;
                    let shell: IFileOperation =
                        CoCreateInstance(&FileOperation, None, CLSCTX_INPROC_SERVER)?;
                    shell
                        .SetOperationFlags(FOFX_RECYCLEONDELETE | FOFX_EARLYFAILURE | FOF_NO_UI)?;
                    let source: IShellItem = SHCreateItemFromParsingName(&path, None)?;
                    let veto: IFileOperationProgressSink = RecycleOnly.into();
                    shell.DeleteItem(&source, &veto)?;
                    shell.PerformOperations()?;
                    if shell.GetAnyOperationsAborted()?.as_bool() {
                        return Err(E_ABORT.into());
                    }
                }
                Ok(())
            })
            .map_err(error)?
            .join()
            .map_err(|_| "trash_worker")?
            .map_err(error)
    }
}

#[cfg(all(windows, test))]
mod tests {
    use super::*;
    #[test]
    #[ignore = "uses the current OS recycle bin for a single generated, uniquely named fixture"]
    fn workspace_recycles_and_restores_only_the_generated_file() {
        let dir = tempfile::tempdir().unwrap();
        let root = super::super::physical_path(dir.path()).unwrap();
        let path = root.join(format!("cerudew-test-{:032x}.txt", rand::random::<u128>()));
        std::fs::write(&path, b"recoverable").unwrap();
        recycle(&path).unwrap();
        assert!(!path.exists());
        let items = trash::os_limited::list()
            .unwrap()
            .into_iter()
            .filter(|item| item.original_path() == path)
            .collect::<Vec<_>>();
        assert_eq!(items.len(), 1);
        trash::os_limited::restore_all(items).unwrap();
        assert_eq!(std::fs::read(path).unwrap(), b"recoverable");
    }
}
