//! Native setup only. WebView2 and the main application are never started.
use super::{error, ModelOffer, Release};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use windows::{
    core::{w, BOOL, HRESULT, HSTRING, PCWSTR},
    Win32::{
        Foundation::{HWND, LPARAM, S_FALSE, S_OK, WPARAM},
        UI::{
            Controls::*,
            WindowsAndMessaging::{SendMessageW, IDCANCEL, IDOK, IDYES},
        },
    },
};

fn config(title: &HSTRING, text: &HSTRING) -> TASKDIALOGCONFIG {
    TASKDIALOGCONFIG {
        cbSize: std::mem::size_of::<TASKDIALOGCONFIG>() as u32,
        pszWindowTitle: w!("Cerudew"),
        pszMainInstruction: PCWSTR(title.as_ptr()),
        pszContent: PCWSTR(text.as_ptr()),
        dwFlags: TDF_ALLOW_DIALOG_CANCELLATION,
        ..Default::default()
    }
}

pub(super) fn confirm(offer: ModelOffer, release: &Release) -> Result<bool, String> {
    let size = format!("{:.1} MB", release.bytes as f64 / 1_000_000.);
    let (title, info) = match offer {
        ModelOffer::Install => (
            "背景切り抜きモデルの追加",
            format!(
                "軽量版は同梱済み。通常版を追加すると自動で優先される。\n\nBiRefNet 通常版 v{}（{size}）\n取得元  Hugging Face",
                release.generation
            ),
        ),
        ModelOffer::Update { from, to } => (
            "通常版モデルを更新する？",
            format!("BiRefNet 通常版 v{from} → v{to}（{size}）\n\n「いいえ」を選ぶと現在のモデルを引き続き使用する。"),
        ),
        ModelOffer::Repair => (
            "通常版モデルを再取得する？",
            format!(
                "現在のファイルを検証できなかった。通常版 v{}（{size}）を取得する。\n手動で配置したファイルは保持される。",
                release.generation
            ),
        ),
        ModelOffer::Keep => return Ok(false),
    };
    let title = HSTRING::from(title);
    let info = HSTRING::from(info);
    let mut options = config(&title, &info);
    if offer == ModelOffer::Install {
        options.dwCommonButtons = TDCBF_OK_BUTTON | TDCBF_CANCEL_BUTTON;
        options.pszVerificationText = w!("通常版をダウンロードする");
    } else {
        options.dwCommonButtons = TDCBF_YES_BUTTON | TDCBF_NO_BUTTON;
        options.nDefaultButton = windows::Win32::UI::WindowsAndMessaging::IDNO.0;
    }
    let mut button = 0;
    let mut checked = BOOL(0);
    // SAFETY: all UTF-16 strings and outputs outlive this modal call.
    unsafe { TaskDialogIndirect(&options, Some(&mut button), None, Some(&mut checked)) }
        .map_err(error)?;
    Ok(button == IDYES.0 || button == IDOK.0 && checked.as_bool())
}

pub(super) fn report_failure() {
    let title = HSTRING::from("通常版モデルを導入できなかった");
    let body = HSTRING::from(concat!(
        "Cerudew のインストールは続行する。使用可能な通常版があればそのまま使い、",
        "なければ同梱の軽量版を使う。\n接続と空き容量を確認し、再度セットアップを実行すると再試行できる。"
    ));
    let mut options = config(&title, &body);
    options.dwCommonButtons = TDCBF_OK_BUTTON;
    // SAFETY: all input strings outlive the dialog.
    let _ = unsafe { TaskDialogIndirect(&options, None, None, None) };
}

#[derive(Default)]
pub(super) struct Progress {
    pub cancelled: AtomicBool,
    pub percent: AtomicU32,
    done: AtomicBool,
}
impl Progress {
    pub fn check(&self) -> Result<(), String> {
        if self.cancelled.load(Ordering::Acquire) {
            Err("cancelled".into())
        } else {
            Ok(())
        }
    }
}

unsafe extern "system" fn on_progress(
    hwnd: HWND,
    msg: TASKDIALOG_NOTIFICATIONS,
    _: WPARAM,
    _: LPARAM,
    context: isize,
) -> HRESULT {
    // SAFETY: the callback is synchronous with TaskDialogIndirect. Only atomics
    // are shared with the worker thread, which is joined before scope exit.
    let state = unsafe { &*(context as *const Progress) };
    if msg == TDN_TIMER {
        let percent = state.percent.load(Ordering::Acquire);
        unsafe {
            SendMessageW(
                hwnd,
                TDM_SET_PROGRESS_BAR_POS.0 as u32,
                Some(WPARAM(percent as usize)),
                None,
            )
        };
        if state.done.load(Ordering::Acquire) {
            unsafe {
                SendMessageW(
                    hwnd,
                    TDM_CLICK_BUTTON.0 as u32,
                    Some(WPARAM(IDCANCEL.0 as usize)),
                    None,
                )
            };
        }
    } else if msg == TDN_BUTTON_CLICKED && !state.done.load(Ordering::Acquire) {
        state.cancelled.store(true, Ordering::Release);
        return S_FALSE;
    }
    S_OK
}

pub(super) fn download(
    work: impl FnOnce(&Progress) -> Result<(), String> + Send,
) -> Result<(), String> {
    let state = Progress::default();
    let title = HSTRING::from("BiRefNet 通常版をダウンロード中");
    let info = HSTRING::from(
        "ファイルを検証してから通常版を有効にする。中止しても既存のモデルは使用できる。",
    );
    std::thread::scope(|scope| {
        let worker = scope.spawn(|| {
            let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| work(&state)))
                .unwrap_or_else(|_| Err("setup_failure".into()));
            state.done.store(true, Ordering::Release);
            result
        });
        let mut options = config(&title, &info);
        options.dwFlags =
            TDF_ALLOW_DIALOG_CANCELLATION | TDF_SHOW_PROGRESS_BAR | TDF_CALLBACK_TIMER;
        options.dwCommonButtons = TDCBF_CANCEL_BUTTON;
        options.lpCallbackData = std::ptr::from_ref(&state) as isize;
        options.pfCallback = Some(on_progress);
        // SAFETY: callback data and strings live until both dialog and worker exit.
        if let Err(e) = unsafe { TaskDialogIndirect(&options, None, None, None) } {
            state.cancelled.store(true, Ordering::Release);
            return Err(error(e));
        }
        worker.join().map_err(|_| "setup_failure")?
    })
}
