//! Moteur de DanCS : parsing des démos CS2 et calcul de la vision des joueurs.
//! Sans la feature `app` (activée par défaut), c'est une bibliothèque Rust sans Tauri.
#[cfg(feature = "app")]
mod app;
#[cfg(not(target_arch = "wasm32"))]
pub mod archive;
#[cfg(feature = "app")]
pub mod assets;
pub mod cache;
pub mod demo;
#[cfg(feature = "dev-tools")]
pub mod dev_tools;
pub mod model;
pub mod vision;
#[cfg(target_arch = "wasm32")]
mod web;
#[cfg(feature = "app")]
mod zones;

#[cfg(feature = "app")]
pub use app::run;
