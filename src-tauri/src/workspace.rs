use serde::Serialize;
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
};

const MAX_GIT_METADATA_BYTES: u64 = 64 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkspacePaths {
    trust_paths: Vec<String>,
    windows: bool,
}

#[tauri::command]
pub(crate) fn workspace_paths(cwd: String) -> Result<WorkspacePaths, String> {
    let cwd = PathBuf::from(cwd);
    if !cwd.is_absolute() || !cwd.is_dir() {
        return Err("无法读取工作区目录。".into());
    }

    let mut trust_paths = Vec::new();
    // Codex checks the working directory before the main Git checkout.
    for path in std::iter::once(cwd.clone()).chain(git_root(&cwd)) {
        for candidate in fs::canonicalize(&path).ok().into_iter().chain([path]) {
            let path = candidate.to_string_lossy().into_owned();
            if !trust_paths.contains(&path) {
                trust_paths.push(path);
            }
        }
    }
    Ok(WorkspacePaths {
        trust_paths,
        windows: cfg!(windows),
    })
}

fn git_root(cwd: &Path) -> Option<PathBuf> {
    for root in cwd.ancestors() {
        let marker = root.join(".git");
        let Ok(metadata) = fs::symlink_metadata(&marker) else {
            continue;
        };
        if metadata.is_dir() {
            if marker.join("HEAD").exists() {
                return Some(root.to_path_buf());
            }
            continue;
        }
        return linked_checkout_root(root, &marker);
    }
    None
}

fn linked_checkout_root(checkout: &Path, marker: &Path) -> Option<PathBuf> {
    let git_dir = checkout.join(read_git_pointer(marker)?);
    if !fs::symlink_metadata(&git_dir).ok()?.is_dir() {
        return None;
    }
    let canonical_git_dir = fs::canonicalize(&git_dir).ok()?;
    let worktrees = canonical_git_dir.parent()?;
    if worktrees.file_name()? != "worktrees" {
        return None;
    }

    let common_dir = worktrees.parent()?;
    let registration =
        canonical_git_dir.join(read_git_metadata(&canonical_git_dir.join("gitdir"))?);
    let linked_common =
        canonical_git_dir.join(read_git_metadata(&canonical_git_dir.join("commondir"))?);
    if registration.file_name()? != ".git"
        || fs::canonicalize(registration.parent()?).ok()? != fs::canonicalize(checkout).ok()?
        || fs::canonicalize(linked_common).ok()? != common_dir
    {
        return None;
    }

    let main_root = git_dir.parent()?.parent()?.parent()?;
    let marker = main_root.join(".git");
    let main_git_dir = if marker.is_dir() {
        marker
    } else {
        main_root.join(read_git_pointer(&marker)?)
    };
    (fs::canonicalize(main_git_dir).ok()? == common_dir).then(|| main_root.to_path_buf())
}

fn read_git_pointer(path: &Path) -> Option<String> {
    let contents = read_git_metadata(path)?;
    let target = contents.strip_prefix("gitdir:")?.trim();
    (!target.is_empty()).then(|| target.to_owned())
}

fn read_git_metadata(path: &Path) -> Option<String> {
    if !fs::symlink_metadata(path).ok()?.is_file() {
        return None;
    }

    let mut value = String::new();
    let file = fs::File::open(path).ok()?;
    let size = file
        .take(MAX_GIT_METADATA_BYTES + 1)
        .read_to_string(&mut value)
        .ok()?;
    (size > 0 && size as u64 <= MAX_GIT_METADATA_BYTES).then(|| value.trim().to_owned())
}
