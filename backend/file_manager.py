import os
import json
import logging
from pathlib import Path

logger = logging.getLogger(__name__)

# Get the directory where this file is located (backend/)
_backend_dir = os.path.dirname(os.path.abspath(__file__))
BASE_DIR = os.path.join(_backend_dir, "user_projects")

os.makedirs(BASE_DIR, exist_ok=True)

def get_full_path(relative_path):
    """Convert relative path to full path, ensuring it's within BASE_DIR"""
    full_path = os.path.join(BASE_DIR, relative_path)
    # Security: ensure path is within BASE_DIR
    full_path = os.path.normpath(full_path)
    if not full_path.startswith(os.path.normpath(BASE_DIR)):
        raise ValueError("Invalid path: outside project directory")
    return full_path

def save_file(relative_path, content):
    """Save file at relative path"""
    path = get_full_path(relative_path)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        f.write(content)

def read_file(relative_path):
    """Read file at relative path"""
    path = get_full_path(relative_path)
    if not os.path.exists(path):
        raise FileNotFoundError(f"File not found: {relative_path}")
    if not os.path.isfile(path):
        raise ValueError(f"Path is not a file: {relative_path}")
    
    try:
        with open(path, "r", encoding="utf-8") as f:
            return f.read()
    except UnicodeDecodeError:
        # If UTF-8 fails, try with error handling
        try:
            with open(path, "r", encoding="utf-8", errors="replace") as f:
                return f.read()
        except Exception as e:
            logger.error(f"Error reading file {relative_path}: {e}")
            raise

def delete_file(relative_path):
    """Delete file at relative path"""
    path = get_full_path(relative_path)
    if os.path.isfile(path):
        os.remove(path)
        return True
    return False

def delete_folder(relative_path):
    """Delete folder at relative path"""
    path = get_full_path(relative_path)
    if os.path.isdir(path):
        import shutil
        shutil.rmtree(path)
        return True
    return False

def create_folder(relative_path):
    """Create folder at relative path"""
    path = get_full_path(relative_path)
    os.makedirs(path, exist_ok=True)
    return True

def list_files_tree(root_path=""):
    """Return file tree structure starting from root_path"""
    try:
        base_path = get_full_path(root_path) if root_path else BASE_DIR
        
        if not os.path.exists(base_path):
            return []
        
        def build_tree(dir_path, rel_path=""):
            tree = []
            try:
                items = sorted(os.listdir(dir_path), key=lambda x: (not os.path.isdir(os.path.join(dir_path, x)), x.lower()))
                for item in items:
                    item_path = os.path.join(dir_path, item)
                    item_rel_path = os.path.join(rel_path, item) if rel_path else item
                    
                    # Normalize path separators
                    item_rel_path = item_rel_path.replace('\\', '/')
                    
                    if os.path.isdir(item_path):
                        tree.append({
                            "name": item,
                            "path": item_rel_path,
                            "type": "folder",
                            "children": build_tree(item_path, item_rel_path)
                        })
                    else:
                        tree.append({
                            "name": item,
                            "path": item_rel_path,
                            "type": "file"
                        })
            except (PermissionError, OSError):
                pass
            return tree
        
        return build_tree(base_path, root_path)
    except Exception as e:
        logger = logging.getLogger(__name__)
        logger.error(f"Error building file tree: {e}")
        return []

def get_file_info(relative_path):
    """Get file metadata"""
    path = get_full_path(relative_path)
    if os.path.exists(path):
        stat = os.stat(path)
        return {
            "name": os.path.basename(path),
            "path": relative_path,
            "size": stat.st_size,
            "modified": stat.st_mtime,
            "type": "folder" if os.path.isdir(path) else "file"
        }
    return None

def search_files(query, root_path=""):
    """Search for files matching query"""
    base_path = get_full_path(root_path)
    results = []
    query_lower = query.lower()
    
    for root, dirs, files in os.walk(base_path):
        rel_root = os.path.relpath(root, get_full_path(""))
        for name in files + dirs:
            if query_lower in name.lower():
                full_path = os.path.join(root, name)
                rel_path = os.path.join(rel_root, name) if rel_root != "." else name
                results.append({
                    "name": name,
                    "path": rel_path,
                    "type": "folder" if os.path.isdir(full_path) else "file"
                })
    return results
