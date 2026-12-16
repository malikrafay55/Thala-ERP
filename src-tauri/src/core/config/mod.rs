//! Disposable debug harness. Never accepts a database path.
use std::{ffi::c_void, mem::size_of, path::PathBuf};
use windows_sys::Win32::System::{JobObjects::*, Threading::GetCurrentProcess};
pub struct Demo {
    pub root: PathBuf,
    pub key: String,
    pub benchmark: bool,
    pub restore: bool,
    job: usize,
}
impl Demo {
    pub fn detect() -> Option<Self> {
        if !std::env::args().any(|s| s == "--synthetic") {
            return None;
        }
        if tauri::is_dev() {
            panic!("The demo requires embedded assets");
        }
        let id = std::env::var("THALAS_DEMO_ID")
            .unwrap()
            .parse::<uuid::Uuid>()
            .unwrap();
        let root = std::env::temp_dir().join(format!("thalas-demo-{id}"));
        let key = std::env::var("THALAS_DEMO_KEY").unwrap();
        assert_eq!(hex::decode(&key).unwrap().len(), 32);
        let cap = std::env::var("THALAS_JOB_GB")
            .unwrap()
            .parse::<usize>()
            .unwrap();
        assert!(matches!(cap, 0 | 4 | 8));
        let restore = std::env::var("THALAS_RESUME").is_ok();
        if restore {
            assert!(root.join("clinic.db").is_file())
        } else {
            std::fs::create_dir(&root).unwrap()
        }
        let job = if cap == 0 {
            0
        } else {
            // SAFETY: private unnamed job, valid process pseudo-handle and correctly sized OS structure.
            // Keep the handle open until process exit to count WebView2 descendants.
            unsafe {
                let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
                assert!(!job.is_null());
                let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
                info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_JOB_MEMORY;
                info.JobMemoryLimit = cap << 30;
                assert_ne!(
                    SetInformationJobObject(
                        job,
                        JobObjectExtendedLimitInformation,
                        (&raw const info).cast::<c_void>(),
                        size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32
                    ),
                    0
                );
                assert_ne!(AssignProcessToJobObject(job, GetCurrentProcess()), 0);
                job as usize
            }
        };
        Some(Self {
            root,
            key,
            benchmark: cap > 0,
            restore,
            job,
        })
    }
    pub fn peak(&self) -> usize {
        if self.job == 0 {
            return 0;
        }
        // SAFETY: this process owns the live job and the output buffer.
        unsafe {
            let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            assert_ne!(
                QueryInformationJobObject(
                    self.job as _,
                    JobObjectExtendedLimitInformation,
                    (&raw mut info).cast::<c_void>(),
                    size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                    std::ptr::null_mut()
                ),
                0
            );
            info.PeakJobMemoryUsed
        }
    }
}
