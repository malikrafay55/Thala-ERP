//! Home: the clinic-day screen. Read-only views over the other slices (today's queue, follow-ups,
//! the month so far and the setup checklist); the actions it offers live in their own slices.
pub mod models;
mod repo;
mod routes;
pub mod service;
pub use routes::router;
