from flask import Flask, request, jsonify, send_from_directory, Response, stream_with_context
from flask_cors import CORS
from dotenv import load_dotenv
import os
import json
import subprocess
import shlex
import re
import logging
from datetime import datetime
from pathlib import Path

logger = logging.getLogger(__name__)

# Load environment variables from .env file
load_dotenv()

from gemini import ask_gemini, ask_gemini_streaming, ask_gemini_with_context
from file_manager import (
    save_file, read_file, list_files_tree, delete_file, delete_folder,
    create_folder, get_file_info, search_files, BASE_DIR
)

app = Flask(__name__, static_folder='../frontend', static_url_path='')
CORS(app)

# In-memory storage for chat history (in production, use a database)
chat_history = {}
settings = {}

# File operations
@app.route("/api/files/tree", methods=["GET"])
def get_file_tree():
    root = request.args.get("root", "")
    return jsonify(list_files_tree(root))

@app.route("/api/files/search", methods=["GET"])
def search():
    query = request.args.get("q", "")
    root = request.args.get("root", "")
    return jsonify(search_files(query, root))

@app.route("/api/file", methods=["POST"])
def save():
    data = request.json
    save_file(data["path"], data["content"])
    return {"status": "saved"}

@app.route("/api/file/<path:filepath>", methods=["GET"])
def open_file(filepath):
    try:
        # Handle URL encoding
        filepath = filepath.replace('%2F', '/').replace('%5C', '/')
        
        # Ensure filepath is not empty
        if not filepath or filepath.strip() == '':
            return jsonify({"error": "File path cannot be empty"}), 400
        
        content = read_file(filepath)
        info = get_file_info(filepath)
        
        # Ensure we return a valid response even if info is None
        return jsonify({
            "content": content if content is not None else "",
            "info": info
        })
    except FileNotFoundError as e:
        logger.error(f"File not found: {filepath} - {e}")
        return jsonify({"error": f"File not found: {filepath}"}), 404
    except PermissionError as e:
        logger.error(f"Permission denied: {filepath} - {e}")
        return jsonify({"error": f"Permission denied: {filepath}"}), 403
    except UnicodeDecodeError as e:
        logger.error(f"Encoding error reading file: {filepath} - {e}")
        return jsonify({"error": f"Cannot read file (encoding issue): {filepath}"}), 400
    except Exception as e:
        logger.error(f"Error opening file {filepath}: {e}", exc_info=True)
        return jsonify({"error": f"Failed to open file: {str(e)}"}), 500

@app.route("/api/file/<path:filepath>", methods=["DELETE"])
def remove_file(filepath):
    try:
        filepath = filepath.replace('%2F', '/').replace('%5C', '/')
        if delete_file(filepath) or delete_folder(filepath):
            return {"status": "deleted"}
        return {"error": "File not found"}, 404
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route("/api/folder/<path:folderpath>", methods=["POST"])
def create_new_folder(folderpath):
    try:
        folderpath = folderpath.replace('%2F', '/').replace('%5C', '/')
        create_folder(folderpath)
        return {"status": "created"}
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route("/api/file/info/<path:filepath>", methods=["GET"])
def file_info(filepath):
    try:
        filepath = filepath.replace('%2F', '/').replace('%5C', '/')
        info = get_file_info(filepath)
        if info:
            return jsonify(info)
        return jsonify({"error": "File not found"}), 404
    except Exception as e:
        return jsonify({"error": str(e)}), 500

# AI endpoints
@app.route("/api/ai", methods=["POST"])
def ai():
    try:
        data = request.json
        if not data:
            return jsonify({"error": "No data provided"}), 400
            
        instruction = data.get("instruction", "").strip()
        if not instruction:
            return jsonify({"error": "Instruction is required"}), 400
            
        chat_id = data.get("chatId", "default")
        stream = data.get("stream", False)
            
        if stream:
            try:
                return Response(
                    stream_with_context(ask_gemini_streaming(
                        instruction,
                        data.get("language", "python"),
                        data.get("code", ""),
                        data.get("context", {}),
                        chat_id
                    )),
                    mimetype="text/event-stream"
                )
            except Exception as e:
                logger.error(f"Error in streaming AI request: {e}", exc_info=True)
                return jsonify({"error": f"Streaming error: {str(e)}"}), 500
            
        try:
            result = ask_gemini(
                        instruction,
                        data.get("language", "python"),
                        data.get("code", ""),
                        data.get("context", {})
                    )
        except ValueError as e:
            # API key missing or configuration error
            logger.error(f"Configuration error: {e}")
            return jsonify({"error": str(e)}), 500
        
        # Check if result is an error
        if result and result.startswith("Error:"):
            error_msg = result.replace("Error:", "").strip()
            logger.error(f"AI request failed: {error_msg}")
            return jsonify({"error": error_msg}), 500
        
        if not result:
            error_msg = "Empty response from AI"
            logger.error(f"AI request failed: {error_msg}")
            return jsonify({"error": error_msg}), 500
        
        # Save to chat history
        if chat_id not in chat_history:
            chat_history[chat_id] = []
        chat_history[chat_id].append({
            "role": "user",
            "content": instruction,
            "timestamp": datetime.now().isoformat()
        })
        chat_history[chat_id].append({
            "role": "assistant",
            "content": result,
            "timestamp": datetime.now().isoformat()
        })
        
        return jsonify({"response": result})
    except Exception as e:
        logger.error(f"Error in AI endpoint: {e}", exc_info=True)
        return jsonify({"error": f"Internal server error: {str(e)}"}), 500

@app.route("/api/ai/context", methods=["POST"])
def ai_with_context():
    data = request.json
    result = ask_gemini_with_context(
        data["instruction"],
        data.get("context", {}),
        data.get("language", "python")
    )
    return jsonify({"response": result})

@app.route("/api/chat/<chat_id>", methods=["GET"])
def get_chat_history(chat_id):
    return jsonify(chat_history.get(chat_id, []))

@app.route("/api/chat/<chat_id>", methods=["DELETE"])
def delete_chat(chat_id):
    if chat_id in chat_history:
        del chat_history[chat_id]
    return {"status": "deleted"}

@app.route("/api/chats", methods=["GET"])
def list_chats():
    return jsonify(list(chat_history.keys()))

# Settings
@app.route("/api/settings", methods=["GET"])
def get_settings():
    return jsonify(settings)

@app.route("/api/settings", methods=["POST"])
def update_settings():
    global settings
    settings.update(request.json)
    return jsonify(settings)

# Error Logging
ERROR_LOG_FILE = os.path.join(os.path.dirname(__file__), "error.txt")

@app.route("/api/errors/log", methods=["POST"])
def log_error():
    """Log an error from the frontend"""
    try:
        data = request.json
        timestamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        error_type = data.get("type", "Error")
        error_message = data.get("message", "Unknown error")
        error_stack = data.get("stack", "")
        error_url = data.get("url", "")
        error_user_agent = data.get("userAgent", "")
        
        error_entry = f"""
{'='*80}
[{timestamp}] {error_type}
{'='*80}
Message: {error_message}
URL: {error_url}
User Agent: {error_user_agent}
Stack Trace:
{error_stack}
{'='*80}
"""
        
        # Append to error log file
        with open(ERROR_LOG_FILE, "a", encoding="utf-8") as f:
            f.write(error_entry)
        
        logger.error(f"Frontend error logged: {error_message}")
        return jsonify({"status": "logged"}), 200
    except Exception as e:
        logger.error(f"Failed to log error: {e}", exc_info=True)
        return jsonify({"error": str(e)}), 500

@app.route("/api/errors", methods=["GET"])
def get_errors():
    """Get error log contents"""
    try:
        if os.path.exists(ERROR_LOG_FILE):
            with open(ERROR_LOG_FILE, "r", encoding="utf-8") as f:
                content = f.read()
            return jsonify({"errors": content, "file": ERROR_LOG_FILE})
        else:
            return jsonify({"errors": "", "file": ERROR_LOG_FILE, "message": "No errors logged yet"})
    except Exception as e:
        logger.error(f"Failed to read error log: {e}", exc_info=True)
        return jsonify({"error": str(e)}), 500

@app.route("/api/errors", methods=["DELETE"])
def clear_errors():
    """Clear error log file"""
    try:
        if os.path.exists(ERROR_LOG_FILE):
            os.remove(ERROR_LOG_FILE)
        return jsonify({"status": "cleared"})
    except Exception as e:
        logger.error(f"Failed to clear error log: {e}", exc_info=True)
        return jsonify({"error": str(e)}), 500

# Terminal endpoint
@app.route("/api/terminal", methods=["POST"])
def execute_command():
    """Execute terminal command and return output"""
    data = request.json
    command = data.get("command", "").strip()
    
    if not command:
        return jsonify({"output": "", "error": "No command provided"}), 400
    
    try:
        # Change to project directory or use provided CWD
        original_cwd = os.getcwd()
        
        # Ensure BASE_DIR is absolute
        base_dir_abs = os.path.abspath(BASE_DIR)
        if not os.path.exists(base_dir_abs):
            os.makedirs(base_dir_abs, exist_ok=True)
        
        target_cwd = data.get("cwd", "")
        if target_cwd:
            target_path = os.path.join(base_dir_abs, target_cwd)
            target_path = os.path.normpath(target_path)
            if os.path.exists(target_path) and os.path.isdir(target_path) and os.path.abspath(target_path).startswith(base_dir_abs):
                os.chdir(target_path)
            else:
                os.chdir(base_dir_abs)
        else:
            os.chdir(base_dir_abs)
        
        try:
            # Handle basic commands
            if command.startswith("cd "):
                path = command[3:].strip().strip('"').strip("'")
                base_dir_abs = os.path.abspath(BASE_DIR)
                current_dir = os.getcwd()
                
                if path:
                    # Handle relative paths from current directory
                    if os.path.isabs(path):
                        # Absolute path - but must be within BASE_DIR
                        path_abs = os.path.abspath(path)
                        if not path_abs.startswith(base_dir_abs):
                            return jsonify({
                                "output": "",
                                "error": "Access denied: outside project directory"
                            })
                        new_path = path_abs
                    else:
                        # Relative path - try from current directory first, then BASE_DIR
                        new_path = os.path.join(current_dir, path)
                        new_path = os.path.normpath(new_path)
                        
                        # If not found or outside BASE_DIR, try from BASE_DIR
                        if not os.path.exists(new_path) or not os.path.abspath(new_path).startswith(base_dir_abs):
                            new_path = os.path.join(base_dir_abs, path)
                            new_path = os.path.normpath(new_path)
                    
                    # Security check - must be within BASE_DIR
                    if not os.path.abspath(new_path).startswith(base_dir_abs):
                        return jsonify({
                            "output": "",
                            "error": "Access denied: outside project directory"
                        })
                    
                    if os.path.exists(new_path) and os.path.isdir(new_path):
                        os.chdir(new_path)
                        rel_cwd = os.path.relpath(os.getcwd(), base_dir_abs)
                        if rel_cwd == "." or rel_cwd == "":
                            rel_cwd = ""
                        return jsonify({
                            "output": f"Changed directory to {path}",
                            "cwd": rel_cwd
                        })
                    else:
                        return jsonify({
                            "output": "",
                            "error": f"Directory not found: {path}"
                        })
                else:
                    os.chdir(base_dir_abs)
                    return jsonify({
                        "output": "Changed directory to project root",
                        "cwd": ""
                    })
            
            elif command == "pwd":
                cwd = os.getcwd()
                base_dir_abs = os.path.abspath(BASE_DIR)
                rel_cwd = os.path.relpath(cwd, base_dir_abs)
                if rel_cwd == "." or rel_cwd == "":
                    rel_cwd = ""
                return jsonify({
                    "output": rel_cwd or "/",
                    "cwd": rel_cwd
                })
            
            elif command in ["ls", "dir"]:
                items = []
                try:
                    for item in sorted(os.listdir(os.getcwd())):
                        item_path = os.path.join(os.getcwd(), item)
                        if os.path.isdir(item_path):
                            items.append(f"{item}/")
                        else:
                            items.append(item)
                    base_dir_abs = os.path.abspath(BASE_DIR)
                    rel_cwd = os.path.relpath(os.getcwd(), base_dir_abs)
                    if rel_cwd == "." or rel_cwd == "":
                        rel_cwd = ""
                    return jsonify({
                        "output": "\n".join(items) if items else "(empty)",
                        "cwd": rel_cwd
                    })
                except PermissionError:
                    return jsonify({
                        "output": "",
                        "error": "Permission denied"
                    })
            
            elif command.startswith("cat ") or command.startswith("type "):
                # Read file content
                filename = command.split(" ", 1)[1].strip().strip('"').strip("'")
                base_dir_abs = os.path.abspath(BASE_DIR)
                current_dir = os.getcwd()
                
                # Resolve path
                if not os.path.isabs(filename):
                    filepath = os.path.join(current_dir, filename)
                    filepath = os.path.normpath(filepath)
                    if not os.path.exists(filepath) or not os.path.abspath(filepath).startswith(base_dir_abs):
                        filepath = os.path.join(base_dir_abs, filename)
                        filepath = os.path.normpath(filepath)
                else:
                    filepath = os.path.normpath(filename)
                
                # Security check
                if not os.path.abspath(filepath).startswith(base_dir_abs):
                    return jsonify({
                        "output": "",
                        "error": "Access denied: outside project directory"
                    })
                
                if os.path.exists(filepath) and os.path.isfile(filepath):
                    with open(filepath, "r", encoding="utf-8", errors="ignore") as f:
                        content = f.read()
                    rel_cwd = os.path.relpath(os.getcwd(), base_dir_abs)
                    if rel_cwd == "." or rel_cwd == "":
                        rel_cwd = ""
                    return jsonify({
                        "output": content,
                        "cwd": rel_cwd
                    })
                else:
                    return jsonify({
                        "output": "",
                        "error": f"File not found: {filename}"
                    })
            
            elif command.startswith("mkdir "):
                args = command[6:].strip()  # Get everything after "mkdir "
                
                # Handle mkdir -p (create parent directories)
                create_parents = args.startswith("-p ")
                if create_parents:
                    dirname = args[3:].strip().strip('"').strip("'")
                else:
                    dirname = args.strip().strip('"').strip("'")
                
                # Handle relative paths - resolve from current directory first
                base_dir_abs = os.path.abspath(BASE_DIR)
                current_dir = os.getcwd()
                
                if not os.path.isabs(dirname):
                    dirpath = os.path.join(current_dir, dirname)
                    dirpath = os.path.normpath(dirpath)
                    # If outside BASE_DIR, try from BASE_DIR
                    if not os.path.abspath(dirpath).startswith(base_dir_abs):
                        dirpath = os.path.join(base_dir_abs, dirname)
                        dirpath = os.path.normpath(dirpath)
                else:
                    dirpath = os.path.normpath(dirname)
                
                # Security check - must be within BASE_DIR
                if not os.path.abspath(dirpath).startswith(base_dir_abs):
                    return jsonify({
                        "output": "",
                        "error": "Access denied: outside project directory"
                    })
                
                # os.makedirs with exist_ok=True already creates parent directories
                os.makedirs(dirpath, exist_ok=True)
                rel_cwd = os.path.relpath(os.getcwd(), base_dir_abs)
                if rel_cwd == "." or rel_cwd == "":
                    rel_cwd = ""
                return jsonify({
                    "output": f"Created directory: {dirname}",
                    "cwd": rel_cwd
                })
            
            elif command.startswith("rm ") or command.startswith("del "):
                filename = command.split(" ", 1)[1].strip().strip('"').strip("'")
                base_dir_abs = os.path.abspath(BASE_DIR)
                current_dir = os.getcwd()
                
                # Resolve path
                if not os.path.isabs(filename):
                    filepath = os.path.join(current_dir, filename)
                    filepath = os.path.normpath(filepath)
                    if not os.path.exists(filepath) or not os.path.abspath(filepath).startswith(base_dir_abs):
                        filepath = os.path.join(base_dir_abs, filename)
                        filepath = os.path.normpath(filepath)
                else:
                    filepath = os.path.normpath(filename)
                
                # Security check
                if not os.path.abspath(filepath).startswith(base_dir_abs):
                    return jsonify({
                        "output": "",
                        "error": "Access denied: outside project directory"
                    })
                
                if os.path.exists(filepath):
                    if os.path.isdir(filepath):
                        import shutil
                        shutil.rmtree(filepath)
                        rel_cwd = os.path.relpath(os.getcwd(), base_dir_abs)
                        if rel_cwd == "." or rel_cwd == "":
                            rel_cwd = ""
                        return jsonify({
                            "output": f"Removed directory: {filename}",
                            "cwd": rel_cwd
                        })
                    else:
                        os.remove(filepath)
                        rel_cwd = os.path.relpath(os.getcwd(), base_dir_abs)
                        if rel_cwd == "." or rel_cwd == "":
                            rel_cwd = ""
                        return jsonify({
                            "output": f"Removed file: {filename}",
                            "cwd": rel_cwd
                        })
                else:
                    return jsonify({
                        "output": "",
                        "error": f"File or directory not found: {filename}"
                    })
            
            elif command == "clear" or command == "cls":
                base_dir_abs = os.path.abspath(BASE_DIR)
                rel_cwd = os.path.relpath(os.getcwd(), base_dir_abs)
                if rel_cwd == "." or rel_cwd == "":
                    rel_cwd = ""
                return jsonify({
                    "output": "CLEAR_SCREEN",
                    "cwd": rel_cwd
                })
            
            elif command.startswith("echo "):
                text = command[5:].strip().strip('"').strip("'")
                base_dir_abs = os.path.abspath(BASE_DIR)
                rel_cwd = os.path.relpath(os.getcwd(), base_dir_abs)
                if rel_cwd == "." or rel_cwd == "":
                    rel_cwd = ""
                return jsonify({
                    "output": text,
                    "cwd": rel_cwd
                })
            
            else:
                # Try to execute as shell command (limited for security)
                # Only allow safe commands
                safe_commands = ["python", "python3", "pip", "pip3", "node", "npm", "npx", "git", 
                               "javac", "java", "gcc", "g++", "go", "rustc", "php", "ruby", "bash", "sh",
                               "ts-node", "tsx", "deno"]
                
                # Parse command - handle both quoted and unquoted paths
                # Use regex to split command while preserving quoted strings, then strip quotes
                parts = re.findall(r'"[^"]*"|\'[^\']*\'|[^\s]+', command)
                command_parts = [p.strip('"').strip("'") for p in parts]
                
                if not command_parts:
                    return jsonify({"output": "", "error": "Invalid command"})
                
                cmd_base = command_parts[0]
                
                # Also allow commands with file paths in quotes
                if cmd_base in safe_commands or any(cmd_base.startswith(cmd) for cmd in safe_commands):
                    # Handle commands with file paths - resolve relative paths correctly
                    processed_parts = [cmd_base]  # Start with the command
                    current_dir = os.getcwd()  # Current working directory (should be test/he after cd)
                    base_dir_abs = os.path.abspath(BASE_DIR)
                    
                    # Process arguments (skip first which is the command)
                    for part in command_parts[1:]:
                        # Clean up part (remove any accidental quotes)
                        part = part.strip('"').strip("'")
                        
                        # Skip empty parts
                        if not part:
                            continue
                        
                        # Try to resolve as file path if it looks like one
                        is_likely_file = ('.' in part and not part.startswith('.')) or ('/' in part) or ('\\' in part)
                        
                        if is_likely_file and not os.path.isabs(part):
                            # Resolve relative path from current working directory
                            potential_path = os.path.join(current_dir, part)
                            potential_path = os.path.normpath(potential_path)
                            
                            # Security check - must be within BASE_DIR
                            if os.path.abspath(potential_path).startswith(base_dir_abs):
                                # Use the absolute path as a string (subprocess.run will handle it)
                                processed_parts.append(potential_path)
                            else:
                                # Try from BASE_DIR as fallback
                                potential_path = os.path.join(base_dir_abs, part)
                                potential_path = os.path.normpath(potential_path)
                                if os.path.abspath(potential_path).startswith(base_dir_abs):
                                    processed_parts.append(potential_path)
                                else:
                                    # Security check failed, use original
                                    processed_parts.append(part)
                        elif os.path.isabs(part):
                            # Absolute path - normalize and check security
                            part_abs = os.path.normpath(part)
                            if os.path.abspath(part_abs).startswith(base_dir_abs):
                                processed_parts.append(part_abs)
                            else:
                                processed_parts.append(part)
                        else:
                            # Regular argument (like flags), pass as-is
                            processed_parts.append(part)
                    
                    # Execute with current directory as CWD
                    result = subprocess.run(
                        processed_parts,
                        capture_output=True,
                        text=True,
                        timeout=60,
                        cwd=current_dir  # Use current_dir which is already set correctly
                    )
                    output = result.stdout
                    if result.stderr:
                        output += f"\n[stderr]\n{result.stderr}"
                    
                    if result.returncode != 0 and not output:
                        output = f"Command failed with exit code {result.returncode}"
                    
                    base_dir_abs_final = os.path.abspath(BASE_DIR)
                    rel_cwd = os.path.relpath(os.getcwd(), base_dir_abs_final)
                    if rel_cwd == "." or rel_cwd == "":
                        rel_cwd = ""
                    return jsonify({
                        "output": output if output else f"Command executed: {command}",
                        "cwd": rel_cwd,
                        "exit_code": result.returncode
                    })
                else:
                    return jsonify({
                        "output": "",
                        "error": f"Command not allowed or not found: {cmd_base}. Allowed: {', '.join(safe_commands + ['ls', 'cd', 'pwd', 'cat', 'mkdir', 'rm', 'clear', 'echo'])}"
                    })
        
        finally:
            os.chdir(original_cwd)
    
    except subprocess.TimeoutExpired:
        return jsonify({
            "output": "",
            "error": "Command timed out"
        }), 500
    
    except Exception as e:
        return jsonify({
            "output": "",
            "error": str(e)
        }), 500

# Serve frontend files - must be after API routes
@app.route("/")
def index():
    return send_from_directory('../frontend', 'index.html')

@app.route("/<path:path>")
def serve_static(path):
    return send_from_directory('../frontend', path)

if __name__ == "__main__":
    app.run(debug=True)
