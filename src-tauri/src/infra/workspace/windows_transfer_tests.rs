//! Exercise the shell's CF_HDROP and copy targets with in-process OLE data.
//! This test never gets or sets the interactive clipboard.
use std::{fs, os::windows::ffi::OsStrExt, path::Path};
use windows::Win32::{
    Foundation::POINTL,
    System::{
        Com::{IDataObject, DVASPECT_CONTENT, FORMATETC, TYMED_HGLOBAL},
        Ole::{
            IDropTarget, OleInitialize, OleUninitialize, ReleaseStgMedium, CF_HDROP,
            DROPEFFECT_COPY,
        },
        SystemServices::{MK_CONTROL, MK_LBUTTON},
    },
    UI::Shell::{
        BHID_DataObject, BHID_SFUIObject, DragQueryFileW, IShellItem, SHCreateItemFromParsingName,
        HDROP,
    },
};
use windows_core::PCWSTR;

fn shell_item(path: &Path) -> IShellItem {
    let text: Vec<_> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    // SAFETY: The UTF-16 buffer is terminated and lives through the call.
    unsafe { SHCreateItemFromParsingName(PCWSTR(text.as_ptr()), None).unwrap() }
}

#[test]
#[ignore = "invokes the desktop shell to copy one isolated temporary fixture"]
fn workspace_shell_file_list_and_folder_drop() {
    let temp = tempfile::tempdir().unwrap();
    let source = temp.path().join("図 A.txt");
    let dest = temp.path().join("Destination");
    fs::write(&source, b"shell test").unwrap();
    fs::create_dir(&dest).unwrap();
    // SAFETY: All COM pointers are used on this apartment and released before
    // uninitializing OLE. The HDROP is read while STGMEDIUM still owns it.
    unsafe {
        OleInitialize(None).unwrap();
        {
            let data: IDataObject = shell_item(&source)
                .BindToHandler(None, &BHID_DataObject)
                .unwrap();
            let format = FORMATETC {
                cfFormat: CF_HDROP.0,
                dwAspect: DVASPECT_CONTENT.0,
                lindex: -1,
                tymed: TYMED_HGLOBAL.0 as u32,
                ..Default::default()
            };
            let mut medium = data.GetData(&format).unwrap();
            let handle = HDROP(medium.u.hGlobal.0);
            let mut item = vec![0; DragQueryFileW(handle, 0, None) as usize + 1];
            let len = DragQueryFileW(handle, 0, Some(&mut item)) as usize;
            ReleaseStgMedium(&mut medium);
            let received = String::from_utf16(&item[..len]).unwrap();
            assert_eq!(Path::new(&received), source);
            let target: IDropTarget = shell_item(&dest)
                .BindToHandler(None, &BHID_SFUIObject)
                .unwrap();
            let mut effect = DROPEFFECT_COPY;
            let point = POINTL::default();
            target
                .DragEnter(&data, MK_CONTROL | MK_LBUTTON, point, &mut effect)
                .unwrap();
            assert_eq!(effect, DROPEFFECT_COPY);
            target.Drop(&data, MK_CONTROL, point, &mut effect).unwrap();
            assert_eq!(effect, DROPEFFECT_COPY);
        }
        OleUninitialize();
    }
    let copied = dest.join(source.file_name().unwrap());
    assert_eq!(fs::read(copied).unwrap(), fs::read(&source).unwrap());
}
