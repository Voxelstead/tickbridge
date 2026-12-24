//! Blocking jobs can outlive a cancelled MCP call. Move the admission permit
//! into the worker so the caller cannot prematurely free its capacity.
use crate::server::Outcome;
use tokio::sync::{Semaphore, SemaphorePermit};

static COMPUTE: Semaphore = Semaphore::const_new(32);
static IMAGES_AND_FILES: Semaphore = Semaphore::const_new(2);

pub fn media() -> Outcome<SemaphorePermit<'static>> {
    IMAGES_AND_FILES
        .try_acquire()
        .map_err(|_| "RENDER_BUSY".into())
}

pub async fn compute<T: Send + 'static>(
    failure: &'static str,
    work: impl FnOnce() -> T + Send + 'static,
) -> Outcome<T> {
    let permit = COMPUTE.try_acquire().map_err(|_| "BACKPRESSURE")?;
    tokio::task::spawn_blocking(move || {
        let _slot = permit;
        work()
    })
    .await
    .map_err(|_| failure.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn cancellation_keeps_worker_admitted_until_it_returns() {
        let (entered, started) = tokio::sync::oneshot::channel();
        let (release, wait) = std::sync::mpsc::channel();
        let (done, finished) = tokio::sync::oneshot::channel();
        let _other = media().unwrap();
        let permit = media().unwrap();
        let task = tokio::spawn(compute("FAILED", move || {
            let _ = entered.send(());
            let _ = wait.recv_timeout(std::time::Duration::from_secs(5));
            drop(permit);
            let _ = done.send(());
        }));
        started.await.unwrap();
        task.abort();
        assert!(task.await.unwrap_err().is_cancelled());
        assert!(media().is_err());
        release.send(()).unwrap();
        finished.await.unwrap();
        assert!(media().is_ok());
    }
}
