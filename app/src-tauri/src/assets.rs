//! Fichiers de Counter-Strike 2, jamais distribués avec l'app : les radars et les icônes sont extraits du
//! CS2 installé chez l'utilisateur, les maillages de collision sont téléchargés depuis awpy-data.
//! Même extraction que scripts/extract_radars.py et scripts/extract_icons.py.
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{self, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::process::Command;

pub const MAPS: [&str; 10] = [
    "de_ancient", "de_anubis", "de_cache", "de_dust2", "de_inferno", "de_mirage", "de_nuke", "de_overpass", "de_train",
    "de_vertigo",
];
const ICONS: [(&str, &str); 2] =
    [("equipment", "panorama/images/icons/equipment"), ("deathnotice", "panorama/images/hud/deathnotice")];
const VPK: &str = "game/csgo/pak01_dir.vpk";
const CS2: &str = "steamapps/common/Counter-Strike Global Offensive";

/// Version d'awpy-data testée avec l'app : seule l'archive qui a cette empreinte est acceptée.
const GEOMETRY_URL: &str = "https://github.com/pnxenopoulos/awpy-data/releases/download/2000942/geometry.zip";
const GEOMETRY_SHA256: &str = "de756f94cc27270cbed5c8c6aa3b9ab04abbc0f0b5107135c4aa69ca21baf605";
pub const GEOMETRY_BYTES: u64 = 56_674_290;
/// Au-delà, une entrée de l'archive VPK ou du zip est refusée (le plus gros maillage fait 10 Mo).
const MAX_FILE_BYTES: u64 = 64 << 20;

#[derive(serde::Serialize)]
pub struct Status {
    pub images: bool,
    pub geometry: bool,
}

pub fn status(dir: &Path) -> Status {
    Status { images: dir.join("radars").is_dir() && dir.join("icons").is_dir(), geometry: dir.join("geometry").is_dir() }
}

/// Image demandée par l'interface (`/radars/de_mirage.png`, `/icons/equipment/ak47.svg`) et son type.
/// Aucun autre chemin n'est servi.
pub fn image(dir: &Path, path: &str) -> Option<(Vec<u8>, &'static str)> {
    let (file, mime) = match *path.trim_start_matches('/').split('/').collect::<Vec<_>>() {
        ["radars", f] if f.strip_suffix(".png").is_some_and(is_name) => (dir.join("radars").join(f), "image/png"),
        ["icons", folder, f] if is_name(folder) && f.strip_suffix(".svg").is_some_and(is_name) => {
            (dir.join("icons").join(folder).join(f), "image/svg+xml")
        }
        _ => return None,
    };
    Some((fs::read(file).ok()?, mime))
}

// ---------- archive du jeu ----------

/// Archive de CS2 dans ce dossier : celui du jeu, une bibliothèque Steam, ou directement `game/csgo`.
pub fn vpk_in(dir: &Path) -> Option<PathBuf> {
    [dir.join(VPK), dir.join(CS2).join(VPK), dir.join("pak01_dir.vpk")].into_iter().find(|p| p.is_file())
}

/// Cherche CS2 dans toutes les bibliothèques Steam.
pub fn find_vpk() -> Option<PathBuf> {
    let steam = steam_dir()?;
    let vdf = fs::read_to_string(steam.join("steamapps/libraryfolders.vdf")).unwrap_or_default();
    std::iter::once(steam).chain(library_paths(&vdf)).find_map(|d| vpk_in(&d))
}

#[cfg(windows)]
fn steam_dir() -> Option<PathBuf> {
    let key = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).open_subkey(r"Software\Valve\Steam").ok()?;
    key.get_value::<String, _>("SteamPath").ok().map(PathBuf::from)
}

#[cfg(not(windows))]
fn steam_dir() -> Option<PathBuf> {
    None
}

/// Lignes `"path"  "D:\\SteamLibrary"` de libraryfolders.vdf.
fn library_paths(vdf: &str) -> Vec<PathBuf> {
    vdf.lines()
        .filter_map(|l| l.trim().strip_prefix("\"path\"")?.trim().strip_prefix('"')?.strip_suffix('"'))
        .map(|p| PathBuf::from(p.replace(r"\\", r"\")))
        .collect()
}

struct Entry {
    preload: Vec<u8>,
    /// Numéro du fichier `pak01_NNN.vpk`, ou 0x7fff si les données suivent l'index.
    archive: u16,
    offset: u64,
    len: u64,
}

struct Vpk {
    path: PathBuf,
    data_start: u64,
    entries: HashMap<String, Entry>,
}

struct Reader<'a>(&'a [u8]);

impl Reader<'_> {
    fn take(&mut self, n: usize) -> Option<&[u8]> {
        let (a, b) = self.0.split_at_checked(n)?;
        self.0 = b;
        Some(a)
    }
    fn u16(&mut self) -> Option<u16> {
        Some(u16::from_le_bytes(self.take(2)?.try_into().ok()?))
    }
    fn u32(&mut self) -> Option<u32> {
        Some(u32::from_le_bytes(self.take(4)?.try_into().ok()?))
    }
    fn text(&mut self) -> Option<String> {
        let n = self.0.iter().position(|&b| b == 0)?;
        let s = String::from_utf8_lossy(self.take(n)?).into_owned();
        self.take(1)?;
        Some(s)
    }
}

impl Vpk {
    fn open(path: &Path) -> Result<Vpk, String> {
        let d = fs::read(path).map_err(|e| format!("cs2Unreadable: {e}"))?;
        Self::parse(path, &d).ok_or_else(|| "cs2Unreadable: unknown VPK format".into())
    }

    /// Index de l'archive : extensions, puis dossiers, puis noms ; chaque liste finit par un texte vide.
    fn parse(path: &Path, d: &[u8]) -> Option<Vpk> {
        let mut r = Reader(d);
        if r.u32()? != 0x55aa_1234 {
            return None;
        }
        let header = match r.u32()? {
            1 => 12,
            2 => 28,
            _ => return None,
        };
        let tree = r.u32()? as usize;
        let mut r = Reader(d.get(header..header + tree)?);
        let mut entries = HashMap::new();
        loop {
            let ext = r.text()?;
            if ext.is_empty() {
                break;
            }
            loop {
                let dir = r.text()?;
                if dir.is_empty() {
                    break;
                }
                loop {
                    let name = r.text()?;
                    if name.is_empty() {
                        break;
                    }
                    let _crc = r.u32()?;
                    let preload = r.u16()? as usize;
                    let (archive, offset, len) = (r.u16()?, r.u32()? as u64, r.u32()? as u64);
                    let _end = r.u16()?;
                    let preload = r.take(preload)?.to_vec();
                    entries.insert(format!("{dir}/{name}.{ext}"), Entry { preload, archive, offset, len });
                }
            }
        }
        Some(Vpk { path: path.into(), data_start: (header + tree) as u64, entries })
    }

    fn read(&self, e: &Entry) -> io::Result<Vec<u8>> {
        if e.len > MAX_FILE_BYTES {
            return Err(io::Error::other("entry too big"));
        }
        let mut out = e.preload.clone();
        let (file, at) = match e.archive {
            0x7fff => (self.path.clone(), self.data_start + e.offset),
            n => (self.path.with_file_name(format!("pak01_{n:03}.vpk")), e.offset),
        };
        let mut f = File::open(file)?;
        f.seek(SeekFrom::Start(at))?;
        let n = f.take(e.len).read_to_end(&mut out)?;
        if n as u64 != e.len {
            return Err(io::ErrorKind::UnexpectedEof.into());
        }
        Ok(out)
    }
}

// ---------- images ----------

/// Texture Source 2 (.vtex_c) des radars (BGRA8888, un seul mip, LZ4 ou brute) -> PNG.
fn radar_png(d: &[u8]) -> Option<Vec<u8>> {
    let u16_at = |o: usize| Some(u16::from_le_bytes(d.get(o..o + 2)?.try_into().ok()?));
    let u32_at = |o: usize| Some(u32::from_le_bytes(d.get(o..o + 4)?.try_into().ok()?) as usize);
    let (mut pos, blocks) = (8 + u32_at(8)?, u32_at(12)?);
    let mut data = None;
    for _ in 0..blocks {
        if d.get(pos..pos + 4)? == b"DATA" {
            data = Some(pos + 4 + u32_at(pos + 4)?);
        }
        pos += 12;
    }
    let h = data? + 20;
    let (w, ht, format, mips) = (u16_at(h)?, u16_at(h + 2)?, *d.get(h + 6)?, *d.get(h + 7)?);
    if format != 28 || mips != 1 {
        return None;
    }
    let size = w as usize * ht as usize * 4;
    let raw = d.get(u32_at(0)?..)?;
    let mut px = if raw.len() == size { raw.to_vec() } else { lz4_flex::block::decompress(raw, size).ok()? };
    if px.len() != size {
        return None;
    }
    px.chunks_exact_mut(4).for_each(|p| p.swap(0, 2));

    let mut out = vec![];
    let mut enc = png::Encoder::new(&mut out, w.into(), ht.into());
    enc.set_color(png::ColorType::Rgba);
    enc.set_depth(png::BitDepth::Eight);
    enc.write_header().ok()?.write_image_data(&px).ok()?;
    Some(out)
}

/// Les .vsvg_c du jeu contiennent le SVG d'origine en clair.
fn svg(d: &[u8]) -> Option<&[u8]> {
    let start = d.windows(4).position(|w| w == b"<svg")?;
    let end = d.windows(6).rposition(|w| w == b"</svg>")? + 6;
    d.get(start..end)
}

/// Extrait radars et icônes vers `dir/radars` et `dir/icons`. Les anciens fichiers ne sont remplacés que
/// si tout a réussi. Une map absente du jeu est passée.
pub fn import_images(vpk: &Path, dir: &Path) -> Result<(), String> {
    let pak = Vpk::open(vpk)?;
    let part = dir.join("import.part");
    let fail = |e: io::Error| format!("cs2ImportFailed: {e}");
    let _ = fs::remove_dir_all(&part);
    let result = (|| {
        fs::create_dir_all(part.join("radars")).map_err(fail)?;
        let mut radars = 0;
        for map in MAPS {
            let Some(e) = pak.entries.get(&format!("panorama/images/overheadmaps/{map}_radar_psd.vtex_c")) else { continue };
            let png = radar_png(&pak.read(e).map_err(fail)?).ok_or_else(|| format!("cs2ImportFailed: {map}"))?;
            fs::write(part.join("radars").join(format!("{map}.png")), png).map_err(fail)?;
            radars += 1;
        }
        let mut icons = 0;
        for (folder, prefix) in ICONS {
            let out = part.join("icons").join(folder);
            fs::create_dir_all(&out).map_err(fail)?;
            for (path, e) in &pak.entries {
                let name = path.strip_prefix(prefix).and_then(|p| p.strip_prefix('/')?.strip_suffix(".vsvg_c"));
                let Some(name) = name.filter(|n| is_name(n)) else { continue };
                if let Some(s) = svg(&pak.read(e).map_err(fail)?) {
                    fs::write(out.join(format!("{name}.svg")), s).map_err(fail)?;
                    icons += 1;
                }
            }
        }
        if radars == 0 || icons == 0 {
            return Err("cs2ImportFailed: no radar or icon in this version of CS2".to_string());
        }
        for d in ["radars", "icons"] {
            let _ = fs::remove_dir_all(dir.join(d));
            fs::rename(part.join(d), dir.join(d)).map_err(fail)?;
        }
        Ok(())
    })();
    let _ = fs::remove_dir_all(&part);
    result
}

/// Nom de fichier sans danger : ni dossier, ni point.
fn is_name(n: &str) -> bool {
    !n.is_empty() && n.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

// ---------- maillages ----------

/// Télécharge les maillages des maps vers `dir/geometry`. `progress` reçoit les octets déjà reçus.
pub fn download_geometry(dir: &Path, progress: &dyn Fn(u64)) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| format!("geometryDownloadFailed: {e}"))?;
    let zip = dir.join("geometry.zip.part");
    let result = fetch(GEOMETRY_URL, &zip, progress).and_then(|_| unpack_geometry(&zip, GEOMETRY_SHA256, dir));
    let _ = fs::remove_file(&zip);
    result
}

/// curl est livré avec Windows depuis la version 1803 : pas de client HTTPS à embarquer.
fn fetch(url: &str, out: &Path, progress: &dyn Fn(u64)) -> Result<(), String> {
    let mut cmd = if cfg!(windows) {
        let root = std::env::var_os("SystemRoot").unwrap_or_else(|| r"C:\Windows".into());
        Command::new(PathBuf::from(root).join(r"System32\curl.exe"))
    } else {
        Command::new("curl")
    };
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut cmd, 0x0800_0000); // sans fenêtre de console
    let mut child = cmd
        .args(["--fail", "--silent", "--location", "--proto", "=https", "--connect-timeout", "20"])
        .args(["--speed-limit", "1000", "--speed-time", "30", "--output"]) // abandon si la connexion se fige
        .arg(out)
        .arg(url)
        .spawn()
        .map_err(|e| format!("geometryDownloadFailed: {e}"))?;
    loop {
        if let Some(status) = child.try_wait().map_err(|e| format!("geometryDownloadFailed: {e}"))? {
            let code = status.code().unwrap_or(-1);
            return if status.success() { Ok(()) } else { Err(format!("geometryDownloadFailed: curl {code}")) };
        }
        progress(fs::metadata(out).map_or(0, |m| m.len()));
        std::thread::sleep(std::time::Duration::from_millis(200));
    }
}

/// Vérifie l'archive, puis en sort les maillages des maps connues.
fn unpack_geometry(zip: &Path, sha256: &str, dir: &Path) -> Result<(), String> {
    let fail = |e: io::Error| format!("geometryDownloadFailed: {e}");
    let mut file = File::open(zip).map_err(fail)?;
    let mut hash = Sha256::new();
    io::copy(&mut file, &mut hash).map_err(fail)?;
    if format!("{:x}", hash.finalize()) != sha256 {
        return Err("geometryCorrupt".into());
    }
    let mut zip = zip::ZipArchive::new(file).map_err(|e| format!("geometryDownloadFailed: {e}"))?;
    let part = dir.join("geometry.part");
    let _ = fs::remove_dir_all(&part);
    fs::create_dir_all(&part).map_err(fail)?;
    let result = (|| {
        for i in 0..zip.len() {
            let entry = zip.by_index(i).map_err(|e| format!("geometryDownloadFailed: {e}"))?;
            let name = entry.name().map_err(|e| format!("geometryDownloadFailed: {e}"))?.rsplit('/').next().unwrap_or("").to_string();
            // seules les maps connues : aucun chemin de l'archive n'est suivi
            if MAPS.iter().any(|m| name == format!("{m}.mesh")) {
                io::copy(&mut entry.take(MAX_FILE_BYTES), &mut File::create(part.join(&name)).map_err(fail)?).map_err(fail)?;
            }
        }
        let _ = fs::remove_dir_all(dir.join("geometry"));
        fs::rename(&part, dir.join("geometry")).map_err(fail)
    })();
    let _ = fs::remove_dir_all(&part);
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("dancs-assets-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    /// Archive VPK v2 d'un seul fichier, données à la suite de l'index.
    fn vpk(ext: &str, dir: &str, name: &str, data: &[u8]) -> Vec<u8> {
        let mut t = format!("{ext}\0{dir}\0{name}\0").into_bytes();
        t.extend([0; 4]); // crc
        t.extend(0u16.to_le_bytes());
        t.extend(0x7fffu16.to_le_bytes());
        t.extend(0u32.to_le_bytes());
        t.extend((data.len() as u32).to_le_bytes());
        t.extend(0xffffu16.to_le_bytes());
        t.extend([0; 3]); // fin des noms, des dossiers, des extensions
        let mut d = vec![];
        for v in [0x55aa_1234u32, 2, t.len() as u32, 0, 0, 0, 0] {
            d.extend(v.to_le_bytes());
        }
        d.extend(t);
        d.extend(data);
        d
    }

    #[test]
    fn steam_libraries() {
        let vdf = "\"libraryfolders\"\n{\n\t\"0\"\n\t{\n\t\t\"path\"\t\t\"D:\\\\Jeux été\"\n\t\t\"label\"\t\t\"\"\n\t}\n}";
        assert_eq!(library_paths(vdf), [PathBuf::from("D:\\Jeux été")]);
    }

    #[test]
    fn reads_vpk_and_refuses_garbage() {
        let d = tmp("vpk");
        let p = d.join("pak01_dir.vpk");
        let bytes = vpk("vsvg_c", "panorama/images/icons/equipment", "ak47", b"xx<svg>a</svg>yy");
        fs::write(&p, &bytes).unwrap();
        assert_eq!(vpk_in(&d), Some(p.clone()));
        let pak = Vpk::open(&p).unwrap();
        let e = &pak.entries["panorama/images/icons/equipment/ak47.vsvg_c"];
        assert_eq!(svg(&pak.read(e).unwrap()), Some(&b"<svg>a</svg>"[..]));
        // index tronqué ou fichier étranger : erreur, jamais de panique
        for n in 0..60 {
            assert!(Vpk::parse(&p, &bytes[..n]).is_none());
        }
        // aucun radar dans cette archive : l'import échoue et ne laisse rien
        assert!(import_images(&p, &d).is_err());
        assert!(!d.join("icons").exists() && !d.join("import.part").exists());
        assert!(radar_png(&bytes).is_none());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn geometry_needs_the_expected_hash() {
        let d = tmp("geo");
        let z = d.join("g.zip");
        let mut w = zip::ZipWriter::new(File::create(&z).unwrap());
        for n in ["de_mirage.mesh", "../evil.mesh", "cs_office.mesh"] {
            w.start_file(n, zip::write::SimpleFileOptions::default()).unwrap();
            w.write_all(b"AWMH").unwrap();
        }
        w.finish().unwrap();
        assert_eq!(unpack_geometry(&z, GEOMETRY_SHA256, &d), Err("geometryCorrupt".into()));
        let sha = format!("{:x}", Sha256::digest(fs::read(&z).unwrap()));
        unpack_geometry(&z, &sha, &d).unwrap();
        let files: Vec<_> = fs::read_dir(d.join("geometry")).unwrap().map(|f| f.unwrap().file_name()).collect();
        assert_eq!(files, ["de_mirage.mesh"]);
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn serves_only_images() {
        let d = tmp("img");
        fs::create_dir_all(d.join("icons/equipment")).unwrap();
        fs::create_dir_all(d.join("radars")).unwrap();
        fs::write(d.join("icons/equipment/ak47.svg"), "<svg>").unwrap();
        fs::write(d.join("secret.png"), "x").unwrap();
        assert_eq!(image(&d, "/icons/equipment/ak47.svg"), Some((b"<svg>".to_vec(), "image/svg+xml")));
        for p in ["/radars/../secret.png", "/secret.png", "/radars/..\\secret.png", "/icons/../radars/x.svg", "/radars/%2e%2e.png", ""] {
            assert_eq!(image(&d, p), None, "{p}");
        }
        let _ = fs::remove_dir_all(&d);
    }

    /// Avec le vrai CS2 et le réseau : `cargo test real_cs2 -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn real_cs2() {
        let d = std::env::var_os("DANCS_ASSETS_OUT").map_or_else(|| tmp("real"), PathBuf::from);
        let vpk = find_vpk().expect("CS2 introuvable");
        println!("{}", vpk.display());
        import_images(&vpk, &d).unwrap();
        download_geometry(&d, &|n| println!("{} %", n * 100 / GEOMETRY_BYTES)).unwrap();
        for m in MAPS {
            assert!(d.join("radars").join(format!("{m}.png")).is_file(), "{m}");
            crate::vision::parse_mesh(&fs::read(d.join("geometry").join(format!("{m}.mesh"))).unwrap()).unwrap();
        }
    }
}
