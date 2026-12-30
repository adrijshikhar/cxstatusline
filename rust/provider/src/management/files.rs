//! Only the versioned provider is executable. State and backups stay private.
use super::{Result, VERSION};
use sha2::{Digest, Sha256};
#[cfg(unix)]
use std::os::unix::fs::{DirBuilderExt, MetadataExt, PermissionsExt};
use std::{
    env, fs,
    io::{self, Write},
    path::{Path, PathBuf},
};
use tempfile::NamedTempFile;

pub(super) struct Paths {
    backed_up: std::cell::Cell<bool>,
    pub home: PathBuf,
    pub codex: PathBuf,
    pub config: PathBuf,
    pub settings: PathBuf,
    pub state: PathBuf,
    pub cache: PathBuf,
    pub data: PathBuf,
}

fn location(name: &str, fallback: PathBuf) -> PathBuf {
    env::var_os(name)
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .unwrap_or(fallback)
}

impl Paths {
    pub fn load() -> Result<Self> {
        let home = crate::home().ok_or("an absolute home directory is required")?;
        let codex = location("CODEX_HOME", home.join(".codex"));
        let data = home.join(".local").join("share");
        #[cfg(windows)]
        let data = location("LOCALAPPDATA", data);
        Ok(Self {
            backed_up: std::cell::Cell::new(false),
            config: codex.join("config.toml"),
            settings: location("XDG_CONFIG_HOME", home.join(".config"))
                .join("cxstatusline")
                .join("settings.json"),
            state: location("XDG_STATE_HOME", home.join(".local").join("state"))
                .join("cxstatusline"),
            cache: location("XDG_CACHE_HOME", home.join(".cache"))
                .join("cxstatusline")
                .join("commands"),
            data: location("XDG_DATA_HOME", data),
            home,
            codex,
        })
    }

    pub fn state_file(&self) -> Result<PathBuf> {
        let real = resolve(&self.codex)?;
        let key = real.to_str().ok_or("Codex path is not UTF-8")?;
        let id = format!(
            "{:x}",
            Sha256::digest(key.trim_start_matches(r"\\?\").as_bytes())
        );
        Ok(self.state.join(format!("native-{}.json", &id[..12])))
    }

    pub fn staged(&self) -> PathBuf {
        self.data
            .join("cxstatusline")
            .join("bin")
            .join(VERSION)
            .join(if cfg!(windows) {
                "cxstatusline.exe"
            } else {
                "cxstatusline"
            })
    }

    pub fn stage(&self) -> Result<PathBuf> {
        fs::create_dir_all(&self.data)?;
        let mut parent = self.data.clone();
        for dir in ["cxstatusline", "bin", VERSION] {
            parent.push(dir);
            private_dir(&parent)?;
        }
        let path = self.staged();
        let source = env::current_exe()?;
        if !path.try_exists()? {
            let mut tmp = NamedTempFile::new_in(&parent)?;
            io::copy(&mut fs::File::open(&source)?, &mut tmp)?;
            #[cfg(unix)]
            tmp.as_file()
                .set_permissions(fs::Permissions::from_mode(0o700))?;
            tmp.as_file().sync_all()?;
            if let Err(e) = tmp.persist_noclobber(&path)
                && e.error.kind() != io::ErrorKind::AlreadyExists
            {
                return Err(e.error.into());
            }
        }
        self.verify_stage()?;
        Ok(path)
    }

    pub fn verify_stage(&self) -> Result<()> {
        let path = self.staged();
        for dir in path.ancestors().skip(1).take(3) {
            check_dir(dir)?;
        }
        let meta = fs::symlink_metadata(&path)?;
        if !meta.is_file() {
            return Err("the staged provider is not a regular file".into());
        }
        #[cfg(unix)]
        if meta.uid() != rustix::process::getuid().as_raw() || meta.mode() & 0o7777 != 0o700 {
            return Err("unsafe staged provider permissions".into());
        }
        if digest(&path)? != digest(&env::current_exe()?)? {
            return Err(
                "a different executable already occupies this version; nothing was replaced".into(),
            );
        }
        Ok(())
    }

    pub fn backup(&self) -> Result<()> {
        if self.backed_up.get() {
            return Ok(());
        }
        let mut folder = None;
        for file in [&self.config, &self.settings, &self.codex.join("hooks.json")] {
            let Some(bytes) = read(file)? else { continue };
            if folder.is_none() {
                private_dir(&self.state)?;
                let backup = self.state.join("backup");
                private_dir(&backup)?;
                let dir = tempfile::Builder::new()
                    .prefix(&format!(
                        "{}-",
                        time::OffsetDateTime::now_utc().unix_timestamp_nanos()
                    ))
                    .tempdir_in(&backup)?
                    .keep();
                #[cfg(unix)]
                fs::set_permissions(&dir, fs::Permissions::from_mode(0o700))?;
                folder = Some(dir);
            }
            atomic(
                &folder.as_ref().unwrap().join(file.file_name().unwrap()),
                &bytes,
                None,
            )?;
        }
        if let Some(dir) = folder {
            println!("Your files from before are copied to {}.", dir.display());
            self.backed_up.set(true);
        }
        Ok(())
    }
}

fn digest(path: &Path) -> Result<Vec<u8>> {
    let mut hash = Sha256::new();
    io::copy(&mut fs::File::open(path)?, &mut hash)?;
    Ok(hash.finalize().to_vec())
}

pub fn private_dir(path: &Path) -> Result<()> {
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    builder.mode(0o700);
    builder.recursive(true).create(path)?;
    check_dir(path)
}

fn check_dir(path: &Path) -> Result<()> {
    let meta = fs::symlink_metadata(path)?;
    if !meta.is_dir() {
        return Err("refusing redirected directory".into());
    }
    #[cfg(unix)]
    if meta.uid() != rustix::process::getuid().as_raw() || meta.mode() & 0o022 != 0 {
        return Err("unsafe directory permissions".into());
    }
    Ok(())
}

// Like realpath, also resolve a missing target or a dangling file link.
pub fn resolve(path: &Path) -> Result<PathBuf> {
    fn walk(path: &Path, left: usize) -> Result<PathBuf> {
        if left == 0 {
            return Err("too many symbolic links".into());
        }
        match path.canonicalize() {
            Ok(real) => Ok(real),
            Err(e) if e.kind() == io::ErrorKind::NotFound => {
                let parent = path.parent().ok_or("path has no parent")?;
                if let Ok(target) = fs::read_link(path) {
                    return walk(&parent.join(target), left - 1);
                }
                Ok(walk(parent, left - 1)?.join(path.file_name().ok_or("missing filename")?))
            }
            Err(e) => Err(e.into()),
        }
    }
    walk(path, 64)
}

pub fn read(path: &Path) -> Result<Option<Vec<u8>>> {
    match fs::read(path) {
        Ok(data) => Ok(Some(data)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}

pub fn atomic(path: &Path, bytes: &[u8], permissions: Option<fs::Permissions>) -> Result<()> {
    let mut tmp = NamedTempFile::new_in(path.parent().ok_or("missing parent directory")?)?;
    tmp.write_all(bytes)?;
    if let Some(mode) = permissions {
        tmp.as_file().set_permissions(mode)?
    }
    tmp.as_file().sync_all()?;
    tmp.persist(path).map_err(|error| error.error)?;
    Ok(())
}

pub(super) struct Original {
    pub path: PathBuf,
    pub bytes: Option<Vec<u8>>,
    mode: Option<fs::Permissions>,
}

impl Original {
    pub fn load(file: &Path) -> Result<Self> {
        let path = resolve(file)?;
        let bytes = read(&path)?;
        let mode = if bytes.is_some() {
            Some(fs::metadata(&path)?.permissions())
        } else {
            None
        };
        Ok(Self { path, bytes, mode })
    }

    pub fn restore(&self) -> Result<()> {
        match &self.bytes {
            Some(bytes) => atomic(&self.path, bytes, self.mode.clone()),
            None => {
                if self.path.try_exists()? {
                    fs::remove_file(&self.path)?
                }
                Ok(())
            }
        }
    }
}
