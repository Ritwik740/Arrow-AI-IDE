// Global state
let editor, editor2;
let currentTabs = [];
let activeTabId = null;
let currentChatId = 'default';
let contextMode = false;
let settings = {
  theme: 'vs-dark',
  fontSize: 14,
  tabSize: 4,
  wordWrap: false,
  minimap: true,
  lineNumbers: true
};

// Monaco Editor initialization
require.config({ paths: { vs: 'https://unpkg.com/monaco-editor@latest/min/vs' }});

require(["vs/editor/editor.main"], function () {
  editor = monaco.editor.create(document.getElementById("editor"), {
    value: "",
    language: "plaintext",
    theme: settings.theme,
    fontSize: settings.fontSize,
    tabSize: settings.tabSize,
    wordWrap: settings.wordWrap ? 'on' : 'off',
    minimap: { enabled: settings.minimap },
    lineNumbers: settings.lineNumbers ? 'on' : 'off',
    automaticLayout: true,
    scrollBeyondLastLine: false
  });

  editor.onDidChangeCursorPosition(updateStatusBar);
  editor.onDidChangeModelContent(() => {
    if (activeTabId) {
      currentTabs.find(t => t.id === activeTabId).modified = true;
      updateTab(activeTabId);
    }
  });

  // Keyboard shortcuts
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, saveCurrentFile);
  
  loadFileTree();
  loadSettings();
  updateStatusBar();
});

// Error Logging
async function logErrorToBackend(error, context = {}) {
  try {
    const errorData = {
      type: error.name || 'Error',
      message: error.message || String(error),
      stack: error.stack || '',
      url: window.location.href,
      userAgent: navigator.userAgent,
      ...context
    };
    
    await fetch('/api/errors/log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(errorData)
    });
  } catch (logError) {
    console.error('Failed to log error to backend:', logError);
  }
}

// Global error handler
window.addEventListener('error', (event) => {
  logErrorToBackend(event.error || new Error(event.message), {
    filename: event.filename,
    lineno: event.lineno,
    colno: event.colno
  });
});

window.addEventListener('unhandledrejection', (event) => {
  logErrorToBackend(event.reason || new Error('Unhandled promise rejection'), {
    type: 'UnhandledPromiseRejection'
  });
});

// File Tree Management
async function loadFileTree() {
  try {
    const res = await fetch('/api/files/tree');
    const tree = await res.json();
    renderFileTree(tree, document.getElementById('file-tree'));
  } catch (error) {
    logErrorToBackend(error, { context: 'loadFileTree' });
    showToast('Failed to load file tree', 'error');
  }
}

function renderFileTree(tree, container) {
  container.innerHTML = '';
  tree.forEach(item => renderTreeItem(item, container, 0));
}

function renderTreeItem(item, container, depth) {
  const div = document.createElement('div');
  div.className = 'tree-item';
  div.style.paddingLeft = `${depth * 16 + 8}px`;
  div.dataset.path = item.path;
  
  const icon = item.type === 'folder' ? '📁' : '📄';
  const hasChildren = item.type === 'folder' && item.children && item.children.length > 0;
  
  div.innerHTML = `
    <span class="tree-icon" ${hasChildren ? 'onclick="event.stopPropagation(); toggleTreeItem(this)"' : ''}>
      ${hasChildren ? '▶' : ''}
    </span>
    <span>${icon} ${item.name}</span>
  `;
  
  div.onclick = (e) => {
    if (item.type === 'file') {
      openFile(item.path);
    } else if (hasChildren) {
      toggleTreeItem(e.target.closest('.tree-icon'));
    }
  };
  
  // Right-click context menu
  div.oncontextmenu = (e) => {
    e.preventDefault();
    showFileContextMenu(e, item);
  };
  
  container.appendChild(div);
  
  if (hasChildren) {
    const childrenDiv = document.createElement('div');
    childrenDiv.className = 'tree-children';
    div.classList.add('has-children');
    div.appendChild(childrenDiv);
    
    item.children.forEach(child => renderTreeItem(child, childrenDiv, depth + 1));
  }
}

function showFileContextMenu(event, item) {
  // Remove existing context menu
  const existingMenu = document.getElementById('context-menu');
  if (existingMenu) existingMenu.remove();
  
  const menu = document.createElement('div');
  menu.id = 'context-menu';
  menu.style.position = 'fixed';
  menu.style.left = `${event.pageX}px`;
  menu.style.top = `${event.pageY}px`;
  menu.style.background = 'var(--bg-secondary)';
  menu.style.border = '1px solid var(--border-color)';
  menu.style.borderRadius = '4px';
  menu.style.padding = '4px';
  menu.style.zIndex = '10000';
  menu.style.boxShadow = '0 4px 12px rgba(0,0,0,0.3)';
  
  if (item.type === 'folder') {
    const newFileBtn = document.createElement('div');
    newFileBtn.textContent = '📄 New File';
    newFileBtn.style.padding = '6px 12px';
    newFileBtn.style.cursor = 'pointer';
    newFileBtn.style.fontSize = '12px';
    newFileBtn.onmouseenter = () => newFileBtn.style.background = 'var(--bg-tertiary)';
    newFileBtn.onmouseleave = () => newFileBtn.style.background = 'transparent';
    newFileBtn.onclick = () => {
      const name = prompt(`New file name (in ${item.path}):`, '');
      if (name) {
        const filePath = `${item.path}/${name}`;
        saveFile(filePath, '').then(() => {
          openFile(filePath);
          loadFileTree();
        });
      }
      menu.remove();
    };
    menu.appendChild(newFileBtn);
    
    const newFolderBtn = document.createElement('div');
    newFolderBtn.textContent = '📁 New Folder';
    newFolderBtn.style.padding = '6px 12px';
    newFolderBtn.style.cursor = 'pointer';
    newFolderBtn.style.fontSize = '12px';
    newFolderBtn.onmouseenter = () => newFolderBtn.style.background = 'var(--bg-tertiary)';
    newFolderBtn.onmouseleave = () => newFolderBtn.style.background = 'transparent';
    newFolderBtn.onclick = () => {
      const name = prompt(`New folder name (in ${item.path}):`, '');
      if (name) {
        const folderPath = `${item.path}/${name}`;
        newFolder(folderPath);
      }
      menu.remove();
    };
    menu.appendChild(newFolderBtn);
    
    const deleteBtn = document.createElement('div');
    deleteBtn.textContent = '🗑️ Delete';
    deleteBtn.style.padding = '6px 12px';
    deleteBtn.style.cursor = 'pointer';
    deleteBtn.style.fontSize = '12px';
    deleteBtn.style.borderTop = '1px solid var(--border-color)';
    deleteBtn.style.marginTop = '4px';
    deleteBtn.style.paddingTop = '8px';
    deleteBtn.onmouseenter = () => deleteBtn.style.background = 'var(--bg-tertiary)';
    deleteBtn.onmouseleave = () => deleteBtn.style.background = 'transparent';
    deleteBtn.onclick = () => {
      if (confirm(`Delete ${item.name}?`)) {
        deleteFileOrFolder(item.path, true);
      }
      menu.remove();
    };
    menu.appendChild(deleteBtn);
  } else {
    const deleteBtn = document.createElement('div');
    deleteBtn.textContent = '🗑️ Delete';
    deleteBtn.style.padding = '6px 12px';
    deleteBtn.style.cursor = 'pointer';
    deleteBtn.style.fontSize = '12px';
    deleteBtn.onmouseenter = () => deleteBtn.style.background = 'var(--bg-tertiary)';
    deleteBtn.onmouseleave = () => deleteBtn.style.background = 'transparent';
    deleteBtn.onclick = () => {
      if (confirm(`Delete ${item.name}?`)) {
        deleteFileOrFolder(item.path, false);
      }
      menu.remove();
    };
    menu.appendChild(deleteBtn);
  }
  
  document.body.appendChild(menu);
  
  // Close menu on click outside
  setTimeout(() => {
    const closeMenu = (e) => {
      if (!menu.contains(e.target)) {
        menu.remove();
        document.removeEventListener('click', closeMenu);
      }
    };
    document.addEventListener('click', closeMenu);
  }, 100);
}

function toggleTreeItem(icon) {
  const item = icon.parentElement;
  const children = item.querySelector('.tree-children');
  if (children) {
    children.classList.toggle('expanded');
    icon.textContent = children.classList.contains('expanded') ? '▼' : '▶';
  }
}

async function openFile(path) {
  const existingTab = currentTabs.find(t => t.path === path);
  if (existingTab) {
    switchToTab(existingTab.id);
    return;
  }
  
  try {
    const res = await fetch(`/api/file/${encodeURIComponent(path)}`);
    
    // Check if response is OK before parsing
    if (!res.ok) {
      const errorData = await res.json().catch(() => ({ error: 'Failed to read file' }));
      throw new Error(errorData.error || `HTTP ${res.status}: Failed to load file`);
    }
    
    const data = await res.json();
    
    // Check if content exists in response
    if (!data || data.content === undefined) {
      throw new Error('Invalid response from server');
    }
    
    const language = detectLanguage(path);
    const tabId = `tab-${Date.now()}`;
    const tab = {
      id: tabId,
      name: path.split('/').pop(),
      path: path,
      content: data.content || '',
      language: language,
      modified: false
    };
    
    currentTabs.push(tab);
    createTab(tab);
    // switchToTab will set the editor value and language
    switchToTab(tabId);
  } catch (error) {
    console.error('Error opening file:', error);
    logErrorToBackend(error, { context: 'openFile', filePath: path });
    showToast(`Failed to open file: ${error.message}`, 'error');
  }
}

function detectLanguage(filename) {
  const ext = filename.split('.').pop().toLowerCase();
  const langMap = {
    'js': 'javascript', 'jsx': 'javascript', 'ts': 'typescript', 'tsx': 'typescript',
    'py': 'python', 'pyw': 'python',
    'html': 'html', 'htm': 'html', 'css': 'css', 'scss': 'scss',
    'json': 'json', 'xml': 'xml', 'yaml': 'yaml', 'yml': 'yaml',
    'md': 'markdown', 'sh': 'shell', 'bash': 'shell',
    'java': 'java', 'c': 'c', 'cpp': 'cpp', 'cs': 'csharp',
    'go': 'go', 'rs': 'rust', 'php': 'php', 'rb': 'ruby',
    'sql': 'sql', 'swift': 'swift', 'kt': 'kotlin'
  };
  return langMap[ext] || 'plaintext';
}

// Tab Management
function createTab(tab) {
  const tabsContainer = document.getElementById('tabs');
  const tabEl = document.createElement('div');
  tabEl.className = 'tab';
  tabEl.id = tab.id;
  tabEl.dataset.tabId = tab.id;
  
  tabEl.innerHTML = `
    <span>${tab.name}${tab.modified ? ' •' : ''}</span>
    <span class="tab-close" onclick="event.stopPropagation(); closeTab('${tab.id}')">✕</span>
  `;
  
  tabEl.onclick = () => switchToTab(tab.id);
  tabsContainer.appendChild(tabEl);
}

function switchToTab(tabId) {
  const tab = currentTabs.find(t => t.id === tabId);
  if (!tab) return;
  
  // Update active state
  document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
  document.getElementById(tabId)?.classList.add('active');
  
  // Save current editor content
  if (activeTabId) {
    const prevTab = currentTabs.find(t => t.id === activeTabId);
    if (prevTab) prevTab.content = editor.getValue();
  }
  
  // Load new tab content
  activeTabId = tabId;
  editor.setValue(tab.content);
  const model = editor.getModel();
  if (model && tab.language) {
    try {
      monaco.editor.setModelLanguage(model, tab.language);
    } catch (error) {
      console.warn('Failed to set language:', error);
      // Continue even if language setting fails
    }
  }
  
  updateStatusBar();
}

function updateTab(tabId) {
  const tab = currentTabs.find(t => t.id === tabId);
  if (!tab) return;
  
  const tabEl = document.getElementById(tabId);
  if (tabEl) {
    tabEl.querySelector('span').textContent = tab.name + (tab.modified ? ' •' : '');
  }
}

function closeTab(tabId) {
  const tabIndex = currentTabs.findIndex(t => t.id === tabId);
  if (tabIndex === -1) return;
  
  const tab = currentTabs[tabIndex];
  if (tab.modified) {
    if (!confirm(`Save changes to ${tab.name}?`)) return;
    saveFile(tab.path, editor.getValue());
  }
  
  currentTabs.splice(tabIndex, 1);
  document.getElementById(tabId)?.remove();
  
  if (activeTabId === tabId) {
    if (currentTabs.length > 0) {
      switchToTab(currentTabs[currentTabs.length - 1].id);
    } else {
      activeTabId = null;
      editor.setValue('');
      updateStatusBar();
    }
  }
}

// File Operations
async function saveFile(path, content) {
  try {
    await fetch('/api/file', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, content })
    });
    
    const tab = currentTabs.find(t => t.path === path);
    if (tab) {
      tab.modified = false;
      tab.content = content;
      updateTab(tab.id);
    }
    
    showToast('File saved', 'success');
    loadFileTree();
  } catch (error) {
    logErrorToBackend(error, { context: 'saveFile', filePath: path });
    showToast('Failed to save file', 'error');
  }
}

async function saveCurrentFile() {
  if (!activeTabId) {
    const name = prompt('File name:');
    if (!name) return;
    const path = name;
    await saveFile(path, editor.getValue());
    openFile(path);
  } else {
    const tab = currentTabs.find(t => t.id === activeTabId);
    if (tab) {
      await saveFile(tab.path, editor.getValue());
    }
  }
}

async function deleteFileOrFolder(path, isFolder) {
  if (!confirm(`Delete ${path}?`)) return;
  
  try {
    await fetch(`/api/file/${encodeURIComponent(path)}`, { method: 'DELETE' });
    showToast('Deleted successfully', 'success');
    loadFileTree();
    
    // Close tab if open
    const tab = currentTabs.find(t => t.path === path);
    if (tab) closeTab(tab.id);
  } catch (error) {
    logErrorToBackend(error, { context: 'deleteItem', itemPath: path });
    showToast('Failed to delete', 'error');
  }
}

async function newFile() {
  // Get current directory from terminal or use root
  const basePath = terminalCwd || '';
  const name = prompt(`File name${basePath ? ` (in ${basePath})` : ''}:\n\nTip: Use "folder/file.ext" to create in subfolder:`, '');
  if (!name) return;
  
  // Handle nested file paths - if name contains /, use it directly, otherwise prepend basePath
  let path = name;
  if (basePath && !name.includes('/')) {
    path = `${basePath}/${name}`;
  }
  
  await saveFile(path, '');
  openFile(path);
}

async function newFolderPrompt() {
  // Get current directory from terminal or use root
  const basePath = terminalCwd || '';
  const folderName = prompt(`Folder name${basePath ? ` (in ${basePath})` : ''}:\n\nTip: Use "folder/subfolder" to create nested folders:`, '');
  if (!folderName) return;
  
  await newFolder(folderName);
}

async function newFolder(folderPath) {
  try {
    // Handle nested folder paths - if folderPath contains /, use it directly, otherwise prepend basePath
    const basePath = terminalCwd || '';
    let fullPath = folderPath;
    if (basePath && !folderPath.includes('/')) {
      fullPath = `${basePath}/${folderPath}`;
    }
    
    await fetch(`/api/folder/${encodeURIComponent(fullPath)}`, { method: 'POST' });
    showToast('Folder created', 'success');
    loadFileTree();
  } catch (error) {
    logErrorToBackend(error, { context: 'newFolder', folderPath: folderPath });
    showToast('Failed to create folder', 'error');
  }
}

async function searchFiles(query) {
  if (!query) {
    loadFileTree();
    return;
  }
  
  try {
    const res = await fetch(`/api/files/search?q=${encodeURIComponent(query)}`);
    const results = await res.json();
    
    const container = document.getElementById('file-tree');
    container.innerHTML = '';
    results.forEach(item => {
      const div = document.createElement('div');
      div.className = 'tree-item';
      div.textContent = `${item.type === 'folder' ? '📁' : '📄'} ${item.name}`;
      div.onclick = () => {
        if (item.type === 'file') openFile(item.path);
      };
      container.appendChild(div);
    });
  } catch (error) {
    logErrorToBackend(error, { context: 'searchFiles', query: query });
    showToast('Search failed', 'error');
  }
}

function refreshFileTree() {
  loadFileTree();
}

// AI Chat
async function askAI(useStream = false) {
  const instruction = document.getElementById('instruction').value.trim();
  if (!instruction) return;
  
  const askBtn = document.getElementById('ask-btn');
  const askBtnText = document.getElementById('ask-btn-text');
  const spinner = document.getElementById('ask-btn-spinner');
  
  askBtn.disabled = true;
  askBtnText.textContent = 'Sending...';
  spinner.classList.remove('hidden');
  
  // Add user message
  addChatMessage('user', instruction);
  document.getElementById('instruction').value = '';
  
  try {
    const tab = activeTabId ? currentTabs.find(t => t.id === activeTabId) : null;
  const code = editor.getValue();
    const selection = editor.getSelection();
    const selectedCode = selection && !selection.isEmpty() ? editor.getModel().getValueInRange(selection) : '';
    
    const context = contextMode ? await getProjectContext() : {};
    const language = tab ? tab.language : detectLanguage(tab?.path || '');
    
    if (useStream) {
      await askAIStreaming(instruction, language, selectedCode || code, context);
    } else {
      const res = await fetch('/api/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instruction,
          language,
          code: selectedCode || code,
          context,
          chatId: currentChatId,
          stream: false
        })
      });

      // Check if response is OK before parsing
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({ error: `HTTP ${res.status}: Request failed` }));
        throw new Error(errorData.error || `HTTP ${res.status}: Request failed`);
      }

      const data = await res.json();
      
      // Check if there's an error in the response
      if (data.error) {
        throw new Error(data.error);
      }
      
      if (!data.response) {
        throw new Error('No response from AI');
      }
      
      addChatMessage('assistant', data.response);
    }
  } catch (error) {
    console.error('AI request error:', error);
    logErrorToBackend(error, { context: 'askAI', instruction: instruction });
    showToast(`AI request failed: ${error.message}`, 'error');
    addChatMessage('assistant', `Error: ${error.message}`);
  } finally {
    askBtn.disabled = false;
    askBtnText.textContent = 'Send';
    spinner.classList.add('hidden');
  }
}

async function askAIStreaming(instruction, language, code, context) {
  const messageDiv = document.createElement('div');
  messageDiv.className = 'chat-message assistant';
  const contentDiv = document.createElement('div');
  contentDiv.className = 'message-content assistant';
  contentDiv.id = 'streaming-message';
  messageDiv.appendChild(contentDiv);
  
  const messagesContainer = document.getElementById('chat-messages');
  messagesContainer.appendChild(messageDiv);
  messagesContainer.scrollTop = messagesContainer.scrollHeight;
  
  let fullContent = '';
  
  try {
    const res = await fetch('/api/ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        instruction,
        language,
        code,
        context,
        chatId: currentChatId,
        stream: true
      })
    });
    
    // Check if response is OK
    if (!res.ok) {
      const errorData = await res.json().catch(() => ({ error: `HTTP ${res.status}: Request failed` }));
      throw new Error(errorData.error || `HTTP ${res.status}: Request failed`);
    }
    
    // Check if response is actually a stream
    const contentType = res.headers.get('content-type');
    if (!contentType || !contentType.includes('text/event-stream')) {
      // Try to parse as JSON error
      const errorData = await res.json().catch(() => ({ error: 'Invalid response format' }));
      throw new Error(errorData.error || 'Invalid response format');
    }
    
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      
      const chunk = decoder.decode(value);
      const lines = chunk.split('\n');
      
      for (const line of lines) {
        if (line.startsWith('data: ')) {
          const data = line.slice(6);
          if (data === '[DONE]') {
            // Finalize message
            if (fullContent.trim()) {
              contentDiv.innerHTML = marked.parse(fullContent);
              contentDiv.querySelectorAll('pre code').forEach(block => {
                hljs.highlightElement(block);
              });
              
              const actionsDiv = document.createElement('div');
              actionsDiv.className = 'message-actions';
              
              const copyBtn = document.createElement('button');
              copyBtn.className = 'message-action-btn';
              copyBtn.textContent = '📋 Copy';
              copyBtn.onclick = () => copyToClipboard(fullContent);
              
              const applyBtn = document.createElement('button');
              applyBtn.className = 'message-action-btn';
              applyBtn.textContent = '✅ Apply';
              applyBtn.onclick = () => applyCodeToEditor(extractCodeBlocks(fullContent));
              
              actionsDiv.appendChild(copyBtn);
              actionsDiv.appendChild(applyBtn);
              messageDiv.appendChild(actionsDiv);
            } else {
              contentDiv.textContent = 'No response received';
            }
            contentDiv.removeAttribute('id');
            return;
          }
          
          try {
            const parsed = JSON.parse(data);
            if (parsed.content) {
              fullContent += parsed.content;
              contentDiv.innerHTML = marked.parse(fullContent) + '<span class="cursor-blink">▋</span>';
              messagesContainer.scrollTop = messagesContainer.scrollHeight;
            }
            if (parsed.error) {
              throw new Error(parsed.error);
            }
          } catch (e) {
            // If it's an error from parsed data, throw it
            if (e instanceof Error && e.message && !e.message.includes('JSON')) {
              throw e;
            }
            // Otherwise skip invalid JSON (might be partial data)
          }
        }
      }
    }
    
    // If we get here without [DONE], finalize what we have
    if (fullContent.trim()) {
      contentDiv.innerHTML = marked.parse(fullContent);
      contentDiv.querySelectorAll('pre code').forEach(block => {
        hljs.highlightElement(block);
      });
      
      const actionsDiv = document.createElement('div');
      actionsDiv.className = 'message-actions';
      
      const copyBtn = document.createElement('button');
      copyBtn.className = 'message-action-btn';
      copyBtn.textContent = '📋 Copy';
      copyBtn.onclick = () => copyToClipboard(fullContent);
      
      const applyBtn = document.createElement('button');
      applyBtn.className = 'message-action-btn';
      applyBtn.textContent = '✅ Apply';
      applyBtn.onclick = () => applyCodeToEditor(extractCodeBlocks(fullContent));
      
      actionsDiv.appendChild(copyBtn);
      actionsDiv.appendChild(applyBtn);
      messageDiv.appendChild(actionsDiv);
    } else {
      contentDiv.textContent = 'No response received from AI';
    }
    contentDiv.removeAttribute('id');
  } catch (error) {
    console.error('Streaming error:', error);
    logErrorToBackend(error, { context: 'askAIStreaming', instruction: instruction });
    contentDiv.innerHTML = `<div style="color: red;">Error: ${error.message}</div>`;
    contentDiv.removeAttribute('id');
    showToast(`AI streaming failed: ${error.message}`, 'error');
  }
}

async function getProjectContext() {
  // Get content of all open files for context
  const context = { files: {} };
  currentTabs.forEach(tab => {
    context.files[tab.path] = tab.content.substring(0, 5000); // Limit size
  });
  return context;
}

function addChatMessage(role, content) {
  const messagesContainer = document.getElementById('chat-messages');
  const messageDiv = document.createElement('div');
  messageDiv.className = `chat-message ${role}`;
  
  const contentDiv = document.createElement('div');
  contentDiv.className = `message-content ${role}`;
  
  if (role === 'assistant') {
    // Render markdown
    contentDiv.innerHTML = marked.parse(content);
    
    // Highlight code blocks
    contentDiv.querySelectorAll('pre code').forEach(block => {
      hljs.highlightElement(block);
    });
    
    // Add action buttons
    const actionsDiv = document.createElement('div');
    actionsDiv.className = 'message-actions';
    
    const copyBtn = document.createElement('button');
    copyBtn.className = 'message-action-btn';
    copyBtn.textContent = '📋 Copy';
    copyBtn.onclick = () => copyToClipboard(content);
    
    const applyBtn = document.createElement('button');
    applyBtn.className = 'message-action-btn';
    applyBtn.textContent = '✅ Apply';
    applyBtn.onclick = () => applyCodeToEditor(extractCodeBlocks(content));
    
    actionsDiv.appendChild(copyBtn);
    actionsDiv.appendChild(applyBtn);
    messageDiv.appendChild(actionsDiv);
  } else {
    contentDiv.textContent = content;
  }
  
  messageDiv.insertBefore(contentDiv, messageDiv.firstChild);
  messagesContainer.appendChild(messageDiv);
  messagesContainer.scrollTop = messagesContainer.scrollHeight;
}

function extractCodeBlocks(content) {
  const codeRegex = /```[\w]*\n([\s\S]*?)```/g;
  const matches = [];
  let match;
  while ((match = codeRegex.exec(content)) !== null) {
    matches.push(match[1].trim());
  }
  return matches.length > 0 ? matches[0] : content;
}

function applyCodeToEditor(code) {
  const selection = editor.getSelection();
  if (selection && !selection.isEmpty()) {
    editor.executeEdits('apply-ai-code', [{
      range: selection,
      text: code
    }]);
  } else {
    editor.setValue(code);
  }
  showToast('Code applied', 'success');
}

function copyToClipboard(text) {
  navigator.clipboard.writeText(text);
  showToast('Copied to clipboard', 'success');
}

function clearChat() {
  document.getElementById('chat-messages').innerHTML = '';
}

function toggleContextMode() {
  contextMode = !contextMode;
  const btn = document.getElementById('context-toggle');
  btn.textContent = `📎 Context: ${contextMode ? 'On' : 'Off'}`;
  btn.classList.toggle('active', contextMode);
}

function handleChatInput(event) {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    askAI();
  }
}

// Chat History
function loadChat(chatId) {
  currentChatId = chatId;
  document.querySelectorAll('.chat-item').forEach(item => item.classList.remove('active'));
  document.querySelector(`[data-chat-id="${chatId}"]`)?.classList.add('active');
  
  fetch(`/api/chat/${chatId}`)
    .then(res => res.json())
    .then(messages => {
      clearChat();
      messages.forEach(msg => {
        addChatMessage(msg.role, msg.content);
      });
    });
}

function newChat() {
  const chatId = `chat-${Date.now()}`;
  const chatList = document.getElementById('chat-history-list');
  const chatItem = document.createElement('div');
  chatItem.className = 'chat-item';
  chatItem.dataset.chatId = chatId;
  chatItem.innerHTML = `
    <span>💬 Chat ${new Date().toLocaleTimeString()}</span>
    <button onclick="event.stopPropagation(); deleteChat('${chatId}')">✕</button>
  `;
  chatItem.onclick = () => loadChat(chatId);
  chatList.insertBefore(chatItem, chatList.querySelector('.new-chat-btn'));
  loadChat(chatId);
}

function deleteChat(chatId) {
  fetch(`/api/chat/${chatId}`, { method: 'DELETE' });
  document.querySelector(`[data-chat-id="${chatId}"]`)?.remove();
  if (currentChatId === chatId) {
    loadChat('default');
  }
}

// Terminal
let terminalCwd = '';
let terminalInitialized = false;

function toggleTerminal() {
  const panel = document.getElementById('terminal-panel');
  panel.classList.toggle('hidden');
  if (!panel.classList.contains('hidden')) {
    document.getElementById('terminal-input').focus();
    // Initialize terminal with current directory on first open
    if (!terminalInitialized) {
      terminalInitialized = true;
      executeTerminalCommand('pwd');
    } else {
      appendTerminalPrompt();
    }
  }
}

function toggleSplitView() {
  const editor2El = document.getElementById('editor-2');
  editor2El.classList.toggle('hidden');
  
  if (!editor2El.classList.contains('hidden') && !editor2) {
    editor2 = monaco.editor.create(editor2El, {
      value: "",
      language: "plaintext",
      theme: settings.theme,
      fontSize: settings.fontSize,
      tabSize: settings.tabSize,
      automaticLayout: true,
      wordWrap: settings.wordWrap ? 'on' : 'off',
      minimap: { enabled: settings.minimap },
      lineNumbers: settings.lineNumbers ? 'on' : 'off'
    });
    
    // Sync with main editor theme changes
    editor2.onDidChangeCursorPosition(() => {
      // Could sync cursor position if needed
    });
  }
}

async function handleTerminalInput(event) {
  if (event.key === 'Enter') {
    const input = document.getElementById('terminal-input');
    const command = input.value.trim();
    
    if (!command) {
      appendTerminalPrompt();
      return;
    }
    
    // Show command in terminal
    appendTerminalOutput(`$ ${command}\n`);
    input.value = '';
    
    // Handle clear command locally
    if (command === 'clear' || command === 'cls') {
      document.getElementById('terminal-content').innerHTML = '';
      appendTerminalPrompt();
      return;
    }
    
    // Execute command via backend
    await executeTerminalCommand(command);
  }
}

async function executeTerminalCommand(command) {
  try {
    const res = await fetch('/api/terminal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
        command,
        cwd: terminalCwd  // Send current working directory
    })
  });

  const data = await res.json();
    
    if (data.output === 'CLEAR_SCREEN') {
      document.getElementById('terminal-content').innerHTML = '';
      appendTerminalPrompt();
      return;
    }
    
    if (data.cwd !== undefined) {
      terminalCwd = data.cwd || '';
      updateTerminalPrompt();
    }
    
    if (data.error) {
      appendTerminalOutput(`Error: ${data.error}\n`, 'error');
    } else if (data.output) {
      appendTerminalOutput(data.output + '\n');
    }
    
    appendTerminalPrompt();
    
    // Refresh file tree if directory changed or files modified
    if (command.startsWith('cd ') || command.startsWith('mkdir ') || command.startsWith('rm ') || 
        command.startsWith('del ') || command.match(/^(python|node|javac|gcc|g\+\+)/)) {
      setTimeout(() => loadFileTree(), 100);
    }
  } catch (error) {
    appendTerminalOutput(`Error: ${error.message}\n`, 'error');
    appendTerminalPrompt();
  }
}

function appendTerminalOutput(text, type = 'normal') {
  const content = document.getElementById('terminal-content');
  const span = document.createElement('span');
  span.textContent = text;
  if (type === 'error') {
    span.style.color = 'var(--error)';
  }
  content.appendChild(span);
  content.scrollTop = content.scrollHeight;
}

function appendTerminalPrompt() {
  updateTerminalPrompt();
  const content = document.getElementById('terminal-content');
  content.scrollTop = content.scrollHeight;
}

function updateTerminalPrompt() {
  const prompt = document.getElementById('terminal-prompt');
  if (terminalCwd) {
    prompt.textContent = `[${terminalCwd}]$`;
  } else {
    prompt.textContent = '$';
  }
}

// Settings
function showSettings() {
  document.getElementById('settings-modal').classList.remove('hidden');
}

function closeSettings() {
  document.getElementById('settings-modal').classList.add('hidden');
}

function loadSettings() {
  fetch('/api/settings')
    .then(res => res.json())
    .then(data => {
      if (Object.keys(data).length > 0) {
        settings = { ...settings, ...data };
        applySettings();
      }
    });
}

function saveSettings() {
  fetch('/api/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(settings)
  });
}

function applySettings() {
  if (editor) {
    editor.updateOptions({
      theme: settings.theme,
      fontSize: settings.fontSize,
      tabSize: settings.tabSize,
      wordWrap: settings.wordWrap ? 'on' : 'off',
      minimap: { enabled: settings.minimap },
      lineNumbers: settings.lineNumbers ? 'on' : 'off'
    });
  }
  
  monaco.editor.setTheme(settings.theme);
  
  // Update settings UI
  document.getElementById('theme-select').value = settings.theme;
  document.getElementById('font-size').value = settings.fontSize;
  document.getElementById('tab-size').value = settings.tabSize;
  document.getElementById('word-wrap').checked = settings.wordWrap;
  document.getElementById('minimap').checked = settings.minimap;
  document.getElementById('line-numbers').checked = settings.lineNumbers;
}

function changeTheme(theme) {
  settings.theme = theme;
  applySettings();
  saveSettings();
}

function changeFontSize(size) {
  settings.fontSize = parseInt(size);
  applySettings();
  saveSettings();
}

function changeTabSize(size) {
  settings.tabSize = parseInt(size);
  applySettings();
  saveSettings();
}

function toggleWordWrap(enabled) {
  settings.wordWrap = enabled;
  applySettings();
  saveSettings();
}

function toggleMinimap(enabled) {
  settings.minimap = enabled;
  applySettings();
  saveSettings();
}

function toggleLineNumbers(enabled) {
  settings.lineNumbers = enabled;
  applySettings();
  saveSettings();
}

function toggleTheme() {
  const themes = ['vs-dark', 'vs', 'hc-black'];
  const currentIndex = themes.indexOf(settings.theme);
  const nextTheme = themes[(currentIndex + 1) % themes.length];
  changeTheme(nextTheme);
}

// UI Toggles
function toggleSidebar() {
  const sidebar = document.getElementById('sidebar');
  const reopenBtn = document.getElementById('sidebar-reopen-btn');
  const menuItem = document.getElementById('sidebar-toggle-menu');
  const toggleBtn = sidebar.querySelector('.sidebar-actions button[onclick="toggleSidebar()"]');
  
  sidebar.classList.toggle('collapsed');
  const isCollapsed = sidebar.classList.contains('collapsed');
  
  reopenBtn.classList.toggle('hidden', !isCollapsed);
  menuItem.textContent = isCollapsed ? '📁 Show Explorer' : '📁 Explorer';
  
  if (toggleBtn) {
    toggleBtn.textContent = isCollapsed ? '▶' : '◀';
    toggleBtn.title = isCollapsed ? 'Show Explorer' : 'Hide Explorer';
  }
}

function toggleAIPanel() {
  const aiPanel = document.getElementById('ai-panel');
  const reopenBtn = document.getElementById('ai-panel-reopen-btn');
  const menuItem = document.getElementById('ai-panel-toggle-menu');
  const toggleBtn = aiPanel.querySelector('.ai-actions button[onclick="toggleAIPanel()"]');
  
  aiPanel.classList.toggle('collapsed');
  const isCollapsed = aiPanel.classList.contains('collapsed');
  
  reopenBtn.classList.toggle('hidden', !isCollapsed);
  menuItem.textContent = isCollapsed ? '🤖 Show AI' : '🤖 AI Assistant';
  
  if (toggleBtn) {
    toggleBtn.textContent = isCollapsed ? '◀' : '▶';
    toggleBtn.title = isCollapsed ? 'Show AI Assistant' : 'Hide AI Assistant';
  }
}

// Status Bar
function updateStatusBar() {
  if (!editor) return;
  
  const position = editor.getPosition();
  const model = editor.getModel();
  const language = model ? monaco.editor.getModelLanguage(model) : '';
  const tab = activeTabId ? currentTabs.find(t => t.id === activeTabId) : null;
  
  document.getElementById('status-cursor').textContent = 
    `Ln ${position.lineNumber}, Col ${position.column}`;
  document.getElementById('status-language').textContent = language || '';
  document.getElementById('status-file').textContent = tab ? tab.path : 'No file open';
}

// Toast Notifications
function showToast(message, type = 'success') {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = message;
  
  container.appendChild(toast);
  
  setTimeout(() => {
    toast.style.animation = 'slideIn 0.3s ease-out reverse';
    setTimeout(() => toast.remove(), 300);
  }, 3000);
}

// Run Code
async function runCode() {
  if (!activeTabId) {
    showToast('No file open to run', 'warning');
    return;
  }
  
  const tab = currentTabs.find(t => t.id === activeTabId);
  if (!tab) return;
  
  const runBtn = document.getElementById('run-btn');
  const runBtnText = document.getElementById('run-btn-text');
  const runBtnSpinner = document.getElementById('run-btn-spinner');
  
  runBtn.disabled = true;
  runBtnText.textContent = 'Running...';
  runBtnSpinner.classList.remove('hidden');
  
  try {
    // Save file first
    const code = editor.getValue();
    await saveFile(tab.path, code);
    
    // Show terminal if hidden
    const terminalPanel = document.getElementById('terminal-panel');
    if (terminalPanel.classList.contains('hidden')) {
      toggleTerminal();
    }
    
    // Change to file's directory (relative to BASE_DIR) if needed
    const fileDir = tab.path.includes('/') ? tab.path.substring(0, tab.path.lastIndexOf('/')) : '';
    const fileName = tab.path.includes('/') ? tab.path.substring(tab.path.lastIndexOf('/') + 1) : tab.path;
    
    if (fileDir) {
      // Try to change to directory, create if it doesn't exist
      const cdResult = await executeTerminalCommand(`cd "${fileDir}"`);
      if (cdResult && cdResult.error && cdResult.error.includes('not found')) {
        // Directory doesn't exist - create it first
        await executeTerminalCommand(`mkdir -p "${fileDir}"`);
        await executeTerminalCommand(`cd "${fileDir}"`);
      }
    } else {
      // If no directory, ensure we're at root
      if (terminalCwd) {
        await executeTerminalCommand('cd ""');
      }
    }
    
    // Determine command based on language - use just filename since we're in the directory
    let command = '';
    
    switch (tab.language) {
      case 'python':
        command = `python "${fileName}"`;
        break;
      case 'javascript':
        command = `node "${fileName}"`;
        break;
      case 'typescript':
        command = `ts-node "${fileName}"`;
        break;
      case 'java':
        const className = fileName.replace('.java', '');
        command = `javac "${fileName}" && java ${className}`;
        break;
      case 'c':
        const cOutput = fileName.replace('.c', '');
        command = `gcc "${fileName}" -o "${cOutput}" && "${cOutput}"`;
        break;
      case 'cpp':
        const cppOutput = fileName.replace('.cpp', '');
        command = `g++ "${fileName}" -o "${cppOutput}" && "${cppOutput}"`;
        break;
      case 'csharp':
        const csExe = fileName.replace('.cs', '.exe');
        command = `csc "${fileName}" && "${csExe}"`;
        break;
      case 'go':
        command = `go run "${fileName}"`;
        break;
      case 'rust':
        const rsOutput = fileName.replace('.rs', '');
        command = `rustc "${fileName}" -o "${rsOutput}" && "${rsOutput}"`;
        break;
      case 'php':
        command = `php "${fileName}"`;
        break;
      case 'ruby':
        command = `ruby "${fileName}"`;
        break;
      case 'shell':
      case 'bash':
        command = `bash "${fileName}"`;
        break;
      default:
        showToast(`Running ${tab.language} files is not yet supported`, 'warning');
        runBtn.disabled = false;
        runBtnText.textContent = '▶ Run';
        runBtnSpinner.classList.add('hidden');
        return;
    }
    
    // Execute command in terminal - we're already in the correct directory
    appendTerminalOutput(`$ ${command}\n`);
    await executeTerminalCommand(command);
  } catch (error) {
    logErrorToBackend(error, { context: 'runCode', tabPath: tab.path, language: tab.language });
    showToast(`Failed to run code: ${error.message}`, 'error');
    appendTerminalOutput(`Error: ${error.message}\n`, 'error');
  } finally {
    runBtn.disabled = false;
    runBtnText.textContent = '▶ Run';
    runBtnSpinner.classList.add('hidden');
  }
}

// Error Log Viewer
async function viewErrors() {
  const modal = document.getElementById('error-modal');
  const content = document.getElementById('error-content');
  
  modal.classList.remove('hidden');
  content.textContent = 'Loading errors...';
  
  try {
    const res = await fetch('/api/errors');
    const data = await res.json();
    
    if (data.errors) {
      content.textContent = data.errors || 'No errors logged yet.';
    } else if (data.message) {
      content.textContent = data.message;
    } else {
      content.textContent = 'No errors found.';
    }
  } catch (error) {
    content.textContent = `Error loading error log: ${error.message}`;
    logErrorToBackend(error, { context: 'viewErrors' });
  }
}

function closeErrorModal() {
  document.getElementById('error-modal').classList.add('hidden');
}

async function refreshErrors() {
  const content = document.getElementById('error-content');
  content.textContent = 'Refreshing...';
  
  try {
    const res = await fetch('/api/errors');
    const data = await res.json();
    
    if (data.errors) {
      content.textContent = data.errors || 'No errors logged yet.';
    } else if (data.message) {
      content.textContent = data.message;
    } else {
      content.textContent = 'No errors found.';
    }
    showToast('Error log refreshed', 'success');
  } catch (error) {
    content.textContent = `Error loading error log: ${error.message}`;
    logErrorToBackend(error, { context: 'refreshErrors' });
    showToast('Failed to refresh error log', 'error');
  }
}

async function clearErrors() {
  if (!confirm('Are you sure you want to clear the error log? This cannot be undone.')) {
    return;
  }
  
  try {
    const res = await fetch('/api/errors', { method: 'DELETE' });
    const data = await res.json();
    
    if (data.status === 'cleared') {
      showToast('Error log cleared', 'success');
      // If error modal is open, refresh it
      const modal = document.getElementById('error-modal');
      if (!modal.classList.contains('hidden')) {
        refreshErrors();
      }
    } else {
      throw new Error(data.error || 'Failed to clear error log');
    }
  } catch (error) {
    logErrorToBackend(error, { context: 'clearErrors' });
    showToast(`Failed to clear error log: ${error.message}`, 'error');
  }
}

// Keyboard shortcuts
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 's') {
    e.preventDefault();
    saveCurrentFile();
  }
  
  if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
    e.preventDefault();
    document.getElementById('instruction').focus();
  }
  
  if ((e.ctrlKey || e.metaKey) && e.key === 'r') {
    e.preventDefault();
    runCode();
  }
  
  if (e.key === 'Escape') {
    closeSettings();
    closeErrorModal();
  }
});

// Initialize
window.addEventListener('load', () => {
  loadFileTree();
  loadChat('default');
});
