//! Windows inbox WinML / DirectML. No additional runtime distribution,
//! filesystem cache or network fallback. Failure is recoverable on CPU.
use windows::{
    core::{Interface, Result, HSTRING},
    Storage::Streams::{DataWriter, InMemoryRandomAccessStream, RandomAccessStreamReference},
    Win32::System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED},
    AI::MachineLearning::*,
};

struct Apartment;
impl Apartment {
    fn enter() -> Result<Self> {
        // SAFETY: native inference runs on a blocking worker. Balance every
        // successful initialization, including S_FALSE, on the same thread.
        unsafe {
            RoInitialize(RO_INIT_MULTITHREADED)?;
        }
        Ok(Self)
    }
}
impl Drop for Apartment {
    fn drop(&mut self) {
        // SAFETY: scoped to the synchronous method that called RoInitialize.
        unsafe {
            RoUninitialize();
        }
    }
}

struct Device {
    session: LearningModelSession,
    input: HSTRING,
    output: HSTRING,
}
impl Device {
    fn open(data: &[u8]) -> Result<Self> {
        let device = LearningModelDevice::Create(LearningModelDeviceKind::DirectXHighPerformance)?;
        let model = {
            let stream = InMemoryRandomAccessStream::new()?;
            stream.SetSize(data.len() as u64)?;
            let writer = DataWriter::CreateDataWriter(&stream)?;
            for chunk in data.chunks(16 * 1024 * 1024) {
                writer.WriteBytes(chunk)?;
                writer.StoreAsync()?.get()?;
            }
            writer.DetachStream()?;
            stream.Seek(0)?;
            let source = RandomAccessStreamReference::CreateFromStream(&stream)?;
            LearningModel::LoadFromStream(&source)?
        };
        let input = model.InputFeatures()?.GetAt(0)?.Name()?;
        let output = model.OutputFeatures()?.GetAt(0)?.Name()?;
        let opts = LearningModelSessionOptions::new()?;
        opts.SetCloseModelOnSessionCreation(true)?;
        let session = LearningModelSession::CreateFromModelOnDeviceWithSessionOptions(
            &model, &device, &opts,
        )?;
        Ok(Self {
            session,
            input,
            output,
        })
    }

    pub(super) fn run(&self, data: &[f32]) -> Result<Vec<f32>> {
        let binding = LearningModelBinding::CreateFromSession(&self.session)?;
        let tensor = TensorFloat::CreateFromShapeArrayAndDataArray(&[1, 3, 1024, 1024], data)?;
        binding.Bind(&self.input, &tensor)?;
        let evaluated = self.session.Evaluate(&binding, &HSTRING::new())?;
        if !evaluated.Succeeded()? {
            return Err(windows::core::HRESULT(evaluated.ErrorStatus()?).into());
        }
        let output: TensorFloat = evaluated.Outputs()?.Lookup(&self.output)?.cast()?;
        let view = output.GetAsVectorView()?;
        let mut logits = vec![0.; 1024 * 1024];
        if view.Size()? as usize != logits.len()
            || view.GetMany(0, &mut logits)? as usize != logits.len()
        {
            return Err(windows::Win32::Foundation::E_INVALIDARG.into());
        }
        Ok(logits)
    }
}

// A WinML session owns DirectML and COM resources. Create, evaluate and
// dispose them on one MTA thread; Tauri blocking jobs may switch threads.
type Reply = std::sync::mpsc::SyncSender<Result<Vec<f32>>>;
type Request = (Vec<f32>, Reply);
pub struct DeviceSession {
    requests: Option<std::sync::mpsc::SyncSender<Request>>,
    worker: Option<std::thread::JoinHandle<()>>,
}
impl DeviceSession {
    pub(super) fn open(data: Vec<u8>) -> std::result::Result<Self, Vec<u8>> {
        let (sender, receiver) = std::sync::mpsc::sync_channel::<Request>(0);
        let (ready, wait) = std::sync::mpsc::sync_channel(0);
        let worker = std::thread::spawn(move || {
            let Ok(_apartment) = Apartment::enter() else {
                let _ = ready.send(Err(data));
                return;
            };
            let Ok(device) = Device::open(&data) else {
                let _ = ready.send(Err(data));
                return;
            };
            drop(data);
            if ready.send(Ok(())).is_err() {
                return;
            }
            while let Ok((input, reply)) = receiver.recv() {
                let _ = reply.send(device.run(&input));
            }
            let _ = device.session.Close();
        });
        match wait.recv() {
            Ok(Ok(())) => Ok(Self {
                requests: Some(sender),
                worker: Some(worker),
            }),
            outcome => {
                let _ = worker.join();
                Err(outcome.unwrap_or_else(|_| Err(Vec::new())).unwrap_err())
            }
        }
    }
    pub(super) fn run(&self, data: Vec<f32>) -> Result<Vec<f32>> {
        let (reply, receive) = std::sync::mpsc::sync_channel(0);
        self.requests
            .as_ref()
            .unwrap()
            .send((data, reply))
            .map_err(|_| windows::Win32::Foundation::E_FAIL)?;
        receive
            .recv()
            .map_err(|_| windows::Win32::Foundation::E_FAIL)?
    }
}
impl Drop for DeviceSession {
    fn drop(&mut self) {
        self.requests.take();
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}
