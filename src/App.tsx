import { useEffect, useMemo, useState } from 'react';
import {
  Download,
  Image as ImageIcon,
  BookOpen,
  HelpCircle,
  Eye,
  Mic2,
  RotateCcw,
  Cloud,
  FolderOpen,
  FolderPlus,
  FilePlus2,
  ArrowDownToLine,
  ArrowUpToLine,
  Trash2,
  ChevronRight,
  ChevronDown,
} from 'lucide-react';
import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';

interface NoteData {
  title: string;
  author: string;
  survey: string;
  question: string;
  read: string;
  recite: string;
  review: string;
}

interface DirectoryFolder {
  id: string;
  name: string;
  parentId: string;
}

interface DirectoryFile {
  id: string;
  folderId: string;
  name: string;
  note: NoteData;
  updatedAt: string;
}

interface WorkspaceState {
  folders: DirectoryFolder[];
  files: DirectoryFile[];
  selectedFolderId: string;
  activeFileId: string;
}

interface WebDavConfig {
  endpoint: string;
  username: string;
  password: string;
}

interface AppNotice {
  id: number;
  type: 'success' | 'error' | 'info';
  message: string;
}

type DirectoryRow =
  | {
    type: 'folder';
    id: string;
    name: string;
    depth: number;
    fileCount: number;
    isCollapsed: boolean;
    hasChildren: boolean;
  }
  | { type: 'file'; id: string; name: string; depth: number; folderId: string };

const ROOT_FOLDER_ID = 'root';
const WORKSPACE_STORAGE_KEY = 'sq3r_workspace_v1';
const WEBDAV_ENDPOINT_KEY = 'sq3r_webdav_endpoint';
const WEBDAV_USERNAME_KEY = 'sq3r_webdav_username';
const SYNC_PROXY_URL_KEY = 'sq3r_sync_proxy_url';
const WEBDAV_SYNC_FILE = 'sq3r-workspace.json';
const LOCAL_SYNC_PROXY_URL = 'http://127.0.0.1:8787';

const EMPTY_NOTE_DATA: NoteData = {
  title: '',
  author: '',
  survey: '',
  question: '',
  read: '',
  recite: '',
  review: '',
};

const STEPS = [
  { key: 'survey', label: '1. 纵览 (Survey)', icon: BookOpen, hint: '浏览目录、标题、图表，快速把握文章结构与核心主题。' },
  { key: 'question', label: '2. 提问 (Question)', icon: HelpCircle, hint: '将标题转化为问题：作者想解决什么问题？这对我有何意义？' },
  { key: 'read', label: '3. 阅读 (Read)', icon: Eye, hint: '带着问题深入阅读，寻找答案，标记重点。' },
  { key: 'recite', label: '4. 背诵 (Recite)', icon: Mic2, hint: '合上书本，用自己的语言复述核心内容，检验理解程度。' },
  { key: 'review', label: '5. 复习 (Review)', icon: RotateCcw, hint: '回顾笔记，建立新旧知识的联系，形成长久记忆。' },
] as const;

function createId(prefix: string) {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }

  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeEntryName(input: string, fallback: string) {
  const trimmed = input.trim();
  const safeName = (trimmed || fallback)
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);

  return safeName || fallback;
}

function normalizeSyncProxyUrl(proxyUrl: string) {
  return proxyUrl.trim().replace(/\/+$/, '');
}

function getDefaultSyncProxyUrl() {
  if (typeof window === 'undefined') {
    return '';
  }

  const host = window.location.hostname;
  const isLocalHost = host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0';
  return isLocalHost ? LOCAL_SYNC_PROXY_URL : '';
}

function getSyncTargetLabel(proxyUrl: string) {
  const baseUrl = normalizeSyncProxyUrl(proxyUrl);
  return baseUrl || '同域 /api';
}

function getExportFileName(title: string) {
  const fallback = 'SQ3R学习笔记';
  const baseName = title.trim() || fallback;
  const safeName = baseName
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);

  return safeName || fallback;
}

function isNoteData(value: unknown): value is NoteData {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.title === 'string' &&
    typeof candidate.author === 'string' &&
    typeof candidate.survey === 'string' &&
    typeof candidate.question === 'string' &&
    typeof candidate.read === 'string' &&
    typeof candidate.recite === 'string' &&
    typeof candidate.review === 'string'
  );
}

function isDirectoryFolder(value: unknown): value is DirectoryFolder {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.id === 'string' &&
    typeof candidate.name === 'string' &&
    typeof candidate.parentId === 'string'
  );
}

function isDirectoryFile(value: unknown): value is DirectoryFile {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.id === 'string' &&
    typeof candidate.folderId === 'string' &&
    typeof candidate.name === 'string' &&
    typeof candidate.updatedAt === 'string' &&
    isNoteData(candidate.note)
  );
}

function isWorkspaceState(value: unknown): value is WorkspaceState {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const candidate = value as Record<string, unknown>;
  return (
    Array.isArray(candidate.folders) &&
    Array.isArray(candidate.files) &&
    typeof candidate.selectedFolderId === 'string' &&
    typeof candidate.activeFileId === 'string' &&
    candidate.folders.every(isDirectoryFolder) &&
    candidate.files.every(isDirectoryFile)
  );
}

function createInitialWorkspace(): WorkspaceState {
  const fileId = createId('file');
  const fileName = '未命名笔记';

  return {
    folders: [],
    files: [
      {
        id: fileId,
        folderId: ROOT_FOLDER_ID,
        name: fileName,
        note: {
          ...EMPTY_NOTE_DATA,
          title: fileName,
        },
        updatedAt: new Date().toISOString(),
      },
    ],
    selectedFolderId: ROOT_FOLDER_ID,
    activeFileId: fileId,
  };
}

function normalizeWorkspaceState(workspace: WorkspaceState): WorkspaceState {
  const seenFolderIds = new Set<string>();

  const normalizedFolders = workspace.folders
    .filter((folder) => {
      if (!folder.id || folder.id === ROOT_FOLDER_ID || seenFolderIds.has(folder.id)) {
        return false;
      }
      seenFolderIds.add(folder.id);
      return true;
    })
    .map((folder) => ({
      id: folder.id,
      name: normalizeEntryName(folder.name, '新目录'),
      parentId: folder.parentId,
    }));

  const validFolderIds = new Set(normalizedFolders.map((folder) => folder.id));

  const folders = normalizedFolders.map((folder) => ({
    ...folder,
    parentId: folder.parentId === ROOT_FOLDER_ID || validFolderIds.has(folder.parentId)
      ? folder.parentId
      : ROOT_FOLDER_ID,
  }));

  const files = workspace.files
    .filter((file) => file.id && isNoteData(file.note))
    .map((file) => ({
      id: file.id,
      folderId: file.folderId === ROOT_FOLDER_ID || validFolderIds.has(file.folderId)
        ? file.folderId
        : ROOT_FOLDER_ID,
      name: normalizeEntryName(file.name, '未命名笔记'),
      note: file.note,
      updatedAt: file.updatedAt || new Date().toISOString(),
    }));

  if (files.length === 0) {
    return createInitialWorkspace();
  }

  const activeFileId = files.some((file) => file.id === workspace.activeFileId)
    ? workspace.activeFileId
    : files[0].id;

  const selectedFolderId =
    workspace.selectedFolderId === ROOT_FOLDER_ID || validFolderIds.has(workspace.selectedFolderId)
      ? workspace.selectedFolderId
      : ROOT_FOLDER_ID;

  return {
    folders,
    files,
    selectedFolderId,
    activeFileId,
  };
}

function loadWorkspaceFromStorage() {
  try {
    const raw = localStorage.getItem(WORKSPACE_STORAGE_KEY);
    if (!raw) {
      return createInitialWorkspace();
    }

    const parsed: unknown = JSON.parse(raw);
    if (!isWorkspaceState(parsed)) {
      return createInitialWorkspace();
    }

    return normalizeWorkspaceState(parsed);
  } catch {
    return createInitialWorkspace();
  }
}

function buildDirectoryRows(workspace: WorkspaceState, collapsedFolderIds: Set<string>): DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const foldersByParent = new Map<string, DirectoryFolder[]>();
  const filesByFolder = new Map<string, DirectoryFile[]>();

  workspace.folders.forEach((folder) => {
    const parentId = folder.parentId || ROOT_FOLDER_ID;
    const list = foldersByParent.get(parentId) ?? [];
    list.push(folder);
    foldersByParent.set(parentId, list);
  });

  workspace.files.forEach((file) => {
    const folderId = file.folderId || ROOT_FOLDER_ID;
    const list = filesByFolder.get(folderId) ?? [];
    list.push(file);
    filesByFolder.set(folderId, list);
  });

  const sortByName = (a: { name: string }, b: { name: string }) =>
    a.name.localeCompare(b.name, 'zh-CN');

  const fileCountMemo = new Map<string, number>();

  const getTotalFileCount = (folderId: string): number => {
    const cached = fileCountMemo.get(folderId);
    if (typeof cached === 'number') {
      return cached;
    }

    const directFilesCount = filesByFolder.get(folderId)?.length ?? 0;
    const childFolders = foldersByParent.get(folderId) ?? [];
    const childFilesCount = childFolders.reduce((sum, folder) => sum + getTotalFileCount(folder.id), 0);
    const total = directFilesCount + childFilesCount;

    fileCountMemo.set(folderId, total);
    return total;
  };

  const walk = (folderId: string, depth: number) => {
    const childFolders = [...(foldersByParent.get(folderId) ?? [])].sort(sortByName);
    childFolders.forEach((folder) => {
      const hasChildren =
        (foldersByParent.get(folder.id)?.length ?? 0) > 0 || (filesByFolder.get(folder.id)?.length ?? 0) > 0;
      const isCollapsed = collapsedFolderIds.has(folder.id);

      rows.push({
        type: 'folder',
        id: folder.id,
        name: folder.name,
        depth,
        fileCount: getTotalFileCount(folder.id),
        isCollapsed,
        hasChildren,
      });

      if (!isCollapsed) {
        walk(folder.id, depth + 1);
      }
    });

    const files = [...(filesByFolder.get(folderId) ?? [])].sort(sortByName);
    files.forEach((file) => {
      rows.push({
        type: 'file',
        id: file.id,
        name: file.name,
        depth,
        folderId: file.folderId,
      });
    });
  };

  walk(ROOT_FOLDER_ID, 0);
  return rows;
}

function collectDescendantFolderIds(folderId: string, folders: DirectoryFolder[]) {
  const folderIds = new Set<string>([folderId]);
  const queue = [folderId];

  while (queue.length > 0) {
    const currentFolderId = queue.shift();
    if (!currentFolderId) {
      continue;
    }

    folders.forEach((folder) => {
      if (folder.parentId === currentFolderId && !folderIds.has(folder.id)) {
        folderIds.add(folder.id);
        queue.push(folder.id);
      }
    });
  }

  return folderIds;
}

export default function App() {
  const [workspace, setWorkspace] = useState<WorkspaceState>(() => loadWorkspaceFromStorage());
  const [isExporting, setIsExporting] = useState(false);
  const [collapsedFolderIds, setCollapsedFolderIds] = useState<Set<string>>(new Set());
  const [newFolderName, setNewFolderName] = useState('');
  const [newFileName, setNewFileName] = useState('');
  const [syncProxyUrl, setSyncProxyUrl] = useState(() => {
    const savedSyncProxyUrl = localStorage.getItem(SYNC_PROXY_URL_KEY);
    return savedSyncProxyUrl ?? getDefaultSyncProxyUrl();
  });
  const [webDavConfig, setWebDavConfig] = useState<WebDavConfig>(() => ({
    endpoint: localStorage.getItem(WEBDAV_ENDPOINT_KEY) ?? '',
    username: localStorage.getItem(WEBDAV_USERNAME_KEY) ?? '',
    password: '',
  }));
  const [isCloudBusy, setIsCloudBusy] = useState(false);
  const [lastSyncAt, setLastSyncAt] = useState('');
  const [notice, setNotice] = useState<AppNotice | null>(null);

  useEffect(() => {
    localStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(workspace));
  }, [workspace]);

  useEffect(() => {
    localStorage.setItem(WEBDAV_ENDPOINT_KEY, webDavConfig.endpoint);
    localStorage.setItem(WEBDAV_USERNAME_KEY, webDavConfig.username);
  }, [webDavConfig.endpoint, webDavConfig.username]);

  useEffect(() => {
    localStorage.setItem(SYNC_PROXY_URL_KEY, syncProxyUrl);
  }, [syncProxyUrl]);

  useEffect(() => {
    if (!notice) {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      setNotice((current) => (current?.id === notice.id ? null : current));
    }, 3000);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [notice]);

  const pushNotice = (type: AppNotice['type'], message: string) => {
    setNotice({ id: Date.now(), type, message });
  };

  const activeFile = useMemo(
    () => workspace.files.find((file) => file.id === workspace.activeFileId) ?? workspace.files[0],
    [workspace.files, workspace.activeFileId],
  );

  const data = activeFile?.note ?? EMPTY_NOTE_DATA;
  const activeFileName = activeFile?.name ?? '未命名笔记';
  const syncTargetLabel = useMemo(() => getSyncTargetLabel(syncProxyUrl), [syncProxyUrl]);
  const directoryRows = useMemo(
    () => buildDirectoryRows(workspace, collapsedFolderIds),
    [workspace, collapsedFolderIds],
  );
  const totalFileCount = workspace.files.length;

  const handleInput = (key: keyof NoteData, value: string) => {
    const updatedAt = new Date().toISOString();

    setWorkspace((prev) => ({
      ...prev,
      files: prev.files.map((file) => {
        if (file.id !== prev.activeFileId) {
          return file;
        }

        return {
          ...file,
          name: key === 'title' ? normalizeEntryName(value, '未命名笔记') : file.name,
          note: { ...file.note, [key]: value },
          updatedAt,
        };
      }),
    }));
  };

  const updateWebDavConfig = (key: keyof WebDavConfig, value: string) => {
    setWebDavConfig((prev) => ({ ...prev, [key]: value }));
  };

  const ensureWebDavReady = () => {
    if (!webDavConfig.endpoint.trim() || !webDavConfig.username.trim() || !webDavConfig.password.trim()) {
      pushNotice('error', '请先填写 WebDAV 地址、用户名和密码');
      return false;
    }

    return true;
  };

  const getProxyApiUrl = (path: '/api/webdav/push' | '/api/webdav/pull') => {
    const baseUrl = normalizeSyncProxyUrl(syncProxyUrl);
    return baseUrl ? `${baseUrl}${path}` : path;
  };

  const requestSyncProxy = async <T,>(
    path: '/api/webdav/push' | '/api/webdav/pull',
    payload: Record<string, unknown>,
  ) => {
    const response = await fetch(getProxyApiUrl(path), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify(payload),
    });

    const bodyText = await response.text();
    let parsed: unknown = null;

    if (bodyText) {
      try {
        parsed = JSON.parse(bodyText);
      } catch {
        parsed = null;
      }
    }

    if (!response.ok) {
      const errorMessage =
        parsed && typeof parsed === 'object' && 'error' in parsed && typeof parsed.error === 'string'
          ? parsed.error
          : `请求失败（${response.status}）`;
      throw new Error(errorMessage);
    }

    return parsed as T;
  };

  const handlePushWorkspace = async () => {
    if (!ensureWebDavReady()) {
      return;
    }

    setIsCloudBusy(true);

    try {
      await requestSyncProxy<{ ok: boolean }>('/api/webdav/push', {
        endpoint: webDavConfig.endpoint,
        username: webDavConfig.username,
        password: webDavConfig.password,
        syncFileName: WEBDAV_SYNC_FILE,
        workspace,
      });

      setLastSyncAt(new Date().toLocaleString('zh-CN'));
      pushNotice('success', '已推送到 WebDAV');
    } catch (err) {
      console.error('WebDAV Push Error:', err);
      const errorMessage = err instanceof Error ? err.message : '未知错误';
      if (errorMessage.includes('Failed to fetch')) {
        pushNotice('error', `无法连接同步接口：${syncTargetLabel}`);
      } else {
        pushNotice('error', `推送失败：${errorMessage}`);
      }
    } finally {
      setIsCloudBusy(false);
    }
  };

  const handlePullWorkspace = async () => {
    if (!ensureWebDavReady()) {
      return;
    }

    setIsCloudBusy(true);

    try {
      const response = await requestSyncProxy<{ workspace: unknown }>('/api/webdav/pull', {
        endpoint: webDavConfig.endpoint,
        username: webDavConfig.username,
        password: webDavConfig.password,
        syncFileName: WEBDAV_SYNC_FILE,
      });

      let payload: unknown = response.workspace;

      if (
        typeof payload === 'object' &&
        payload !== null &&
        Object.prototype.hasOwnProperty.call(payload, 'workspace')
      ) {
        payload = (payload as { workspace: unknown }).workspace;
      }

      if (!isWorkspaceState(payload)) {
        throw new Error('云端同步文件结构不正确');
      }

      setWorkspace(normalizeWorkspaceState(payload));
      setLastSyncAt(new Date().toLocaleString('zh-CN'));
      pushNotice('success', '已从 WebDAV 拉取并覆盖本地目录');
    } catch (err) {
      console.error('WebDAV Pull Error:', err);
      const errorMessage = err instanceof Error ? err.message : '未知错误';
      if (errorMessage.includes('云端同步文件不存在')) {
        pushNotice('info', `云端未找到同步文件：${WEBDAV_SYNC_FILE}`);
      } else if (errorMessage.includes('Failed to fetch')) {
        pushNotice('error', `无法连接同步接口：${syncTargetLabel}`);
      } else {
        pushNotice('error', `拉取失败：${errorMessage}`);
      }
    } finally {
      setIsCloudBusy(false);
    }
  };

  const handleSelectFolder = (folderId: string) => {
    setWorkspace((prev) => ({
      ...prev,
      selectedFolderId: folderId,
    }));
  };

  const handleToggleFolder = (folderId: string) => {
    setCollapsedFolderIds((prev) => {
      const next = new Set(prev);
      if (next.has(folderId)) {
        next.delete(folderId);
      } else {
        next.add(folderId);
      }

      return next;
    });
  };

  const handleSelectFile = (fileId: string) => {
    setWorkspace((prev) => {
      const target = prev.files.find((file) => file.id === fileId);
      if (!target) {
        return prev;
      }

      return {
        ...prev,
        activeFileId: target.id,
        selectedFolderId: target.folderId,
      };
    });
  };

  const handleCreateFolder = () => {
    const folderName = normalizeEntryName(newFolderName, '新目录');
    const parentFolderId = workspace.selectedFolderId;

    if (parentFolderId !== ROOT_FOLDER_ID) {
      setCollapsedFolderIds((prev) => {
        if (!prev.has(parentFolderId)) {
          return prev;
        }

        const next = new Set(prev);
        next.delete(parentFolderId);
        return next;
      });
    }

    setWorkspace((prev) => {
      const folderId = createId('folder');
      return {
        ...prev,
        folders: [
          ...prev.folders,
          {
            id: folderId,
            name: folderName,
            parentId: prev.selectedFolderId,
          },
        ],
        selectedFolderId: folderId,
      };
    });

    setNewFolderName('');
  };

  const handleCreateFile = () => {
    const fileName = normalizeEntryName(newFileName, '未命名笔记');

    setWorkspace((prev) => {
      const fileId = createId('file');
      const targetFolderId = prev.selectedFolderId;

      return {
        ...prev,
        files: [
          ...prev.files,
          {
            id: fileId,
            folderId: targetFolderId,
            name: fileName,
            note: {
              ...EMPTY_NOTE_DATA,
              title: fileName,
            },
            updatedAt: new Date().toISOString(),
          },
        ],
        activeFileId: fileId,
      };
    });

    setNewFileName('');
  };

  const handleDeleteFile = (fileId: string) => {
    setWorkspace((prev) => {
      const targetFile = prev.files.find((file) => file.id === fileId);
      if (!targetFile) {
        return prev;
      }

      const remainingFiles = prev.files.filter((file) => file.id !== fileId);

      if (remainingFiles.length === 0) {
        const fallbackWorkspace = createInitialWorkspace();
        return {
          ...prev,
          folders: prev.folders,
          files: fallbackWorkspace.files,
          activeFileId: fallbackWorkspace.activeFileId,
          selectedFolderId: ROOT_FOLDER_ID,
        };
      }

      const nextActiveFileId = prev.activeFileId === fileId ? remainingFiles[0].id : prev.activeFileId;

      return {
        ...prev,
        files: remainingFiles,
        activeFileId: nextActiveFileId,
      };
    });
  };

  const handleDeleteFolder = (folderId: string) => {
    if (folderId === ROOT_FOLDER_ID) {
      return;
    }

    const folderIdsToDelete = collectDescendantFolderIds(folderId, workspace.folders);
    setCollapsedFolderIds((prev) => {
      const next = new Set(prev);
      folderIdsToDelete.forEach((id) => {
        next.delete(id);
      });
      return next;
    });

    setWorkspace((prev) => {
      const targetFolder = prev.folders.find((folder) => folder.id === folderId);
      if (!targetFolder) {
        return prev;
      }

      const folderIdsToDeleteInPrev = collectDescendantFolderIds(folderId, prev.folders);
      const remainingFolders = prev.folders.filter((folder) => !folderIdsToDeleteInPrev.has(folder.id));
      const remainingFiles = prev.files.filter((file) => !folderIdsToDeleteInPrev.has(file.folderId));

      const remainingFolderIds = new Set(remainingFolders.map((folder) => folder.id));
      let nextSelectedFolderId = prev.selectedFolderId;

      if (folderIdsToDeleteInPrev.has(prev.selectedFolderId)) {
        nextSelectedFolderId =
          targetFolder.parentId === ROOT_FOLDER_ID || remainingFolderIds.has(targetFolder.parentId)
            ? targetFolder.parentId
            : ROOT_FOLDER_ID;
      }

      if (remainingFiles.length === 0) {
        const fallbackWorkspace = createInitialWorkspace();
        return {
          ...prev,
          folders: remainingFolders,
          files: fallbackWorkspace.files,
          activeFileId: fallbackWorkspace.activeFileId,
          selectedFolderId: ROOT_FOLDER_ID,
        };
      }

      let nextActiveFileId = prev.activeFileId;
      if (!remainingFiles.some((file) => file.id === nextActiveFileId)) {
        nextActiveFileId = remainingFiles[0].id;
      }

      return {
        ...prev,
        folders: remainingFolders,
        files: remainingFiles,
        selectedFolderId: nextSelectedFolderId,
        activeFileId: nextActiveFileId,
      };
    });
  };

  const handleExport = async (type: 'image' | 'pdf') => {
    if (isExporting) {
      return;
    }

    const element = document.getElementById('paper-preview');
    if (!element) {
      pushNotice('error', '无法找到预览内容，请刷新页面重试');
      return;
    }

    const exportFileName = getExportFileName(data.title || activeFileName);
    const pdfScale = 1.25;
    const pdfJpegQuality = 0.88;

    setIsExporting(true);

    try {
      const canvas = await html2canvas(element, {
        scale: type === 'pdf' ? pdfScale : 2,
        useCORS: true,
        allowTaint: true,
        backgroundColor: '#ffffff',
        onclone: (clonedDoc) => {
          const clonedElement = clonedDoc.getElementById('paper-preview');
          if (clonedElement) {
            clonedElement.style.transform = 'none';
            clonedElement.style.margin = '0';
            clonedElement.style.boxShadow = 'none';
          }
        },
      });

      if (type === 'image') {
        const link = document.createElement('a');
        link.download = `${exportFileName}.png`;
        link.href = canvas.toDataURL('image/png');
        link.click();
      } else {
        const imgData = canvas.toDataURL('image/jpeg', pdfJpegQuality);

        const pdf = new jsPDF({
          orientation: 'p',
          unit: 'mm',
          format: 'a4',
          compress: true,
        });

        const pageWidth = pdf.internal.pageSize.getWidth();
        const pageHeight = pdf.internal.pageSize.getHeight();
        const imgWidth = pageWidth;
        const imgHeight = (canvas.height * imgWidth) / canvas.width;
        let renderedHeight = pageHeight;

        pdf.addImage(imgData, 'JPEG', 0, 0, imgWidth, imgHeight, undefined, 'MEDIUM');

        while (renderedHeight + 0.1 < imgHeight) {
          pdf.addPage();
          pdf.addImage(imgData, 'JPEG', 0, -renderedHeight, imgWidth, imgHeight, undefined, 'MEDIUM');
          renderedHeight += pageHeight;
        }

        pdf.save(`${exportFileName}.pdf`);
      }
    } catch (err) {
      console.error('Export Error Detailed:', err);
      pushNotice('error', '导出发生错误，请查看控制台日志。');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="flex h-screen w-full bg-[#F3F4F6] overflow-hidden">
      <div className="w-[400px] flex-shrink-0 bg-white border-r border-gray-200 flex flex-col z-10 shadow-sm animate-slide-in-left">
        <div className="p-5 border-b border-gray-100 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-gray-200 bg-gray-50 text-gray-600 shadow-sm">
              <BookOpen size={15} />
            </span>
            <div className="font-semibold text-lg text-gray-800 truncate">SQ3R 学习笔记</div>
          </div>
          <div className="text-xs text-gray-400 truncate" title={activeFileName}>{activeFileName}</div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-8 custom-scrollbar">
          <div className="space-y-3 rounded-lg border border-gray-200 bg-gray-50 p-4 animate-fade-in-up">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-gray-700">
                <FolderOpen size={16} className="text-gray-500" />
                文件目录
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex gap-1">
                <input
                  type="text"
                  className="min-w-0 flex-1 rounded-md border border-gray-200 bg-white px-2 py-1 text-xs text-gray-700 outline-none focus:border-gray-400 focus:ring-2 focus:ring-gray-200"
                  placeholder="输入目录名"
                  value={newFolderName}
                  onChange={(event) => setNewFolderName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      handleCreateFolder();
                    }
                  }}
                />
                <button
                  type="button"
                  onClick={handleCreateFolder}
                  className="ui-lift inline-flex items-center gap-1 rounded-md border border-gray-300 bg-white px-2 py-1 text-xs text-gray-600 hover:bg-gray-100"
                >
                  <FolderPlus size={12} />
                  新目录
                </button>
              </div>

              <div className="flex gap-1">
                <input
                  type="text"
                  className="min-w-0 flex-1 rounded-md border border-gray-200 bg-white px-2 py-1 text-xs text-gray-700 outline-none focus:border-gray-400 focus:ring-2 focus:ring-gray-200"
                  placeholder="输入文件名"
                  value={newFileName}
                  onChange={(event) => setNewFileName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      handleCreateFile();
                    }
                  }}
                />
                <button
                  type="button"
                  onClick={handleCreateFile}
                  className="ui-lift inline-flex items-center gap-1 rounded-md border border-gray-300 bg-white px-2 py-1 text-xs text-gray-600 hover:bg-gray-100"
                >
                  <FilePlus2 size={12} />
                  新文件
                </button>
              </div>
            </div>

            <div className="max-h-56 overflow-y-auto rounded-md border border-gray-200 bg-white">
              <button
                type="button"
                onClick={() => handleSelectFolder(ROOT_FOLDER_ID)}
                className={`w-full border-b border-gray-100 px-3 py-2 text-left text-xs font-medium ${
                  workspace.selectedFolderId === ROOT_FOLDER_ID ? 'bg-gray-100 text-gray-800' : 'text-gray-600 hover:bg-gray-50'
                }`}
              >
                <span className="inline-flex items-center gap-1">
                  根目录
                  <span className="text-[11px] text-gray-400">({totalFileCount})</span>
                </span>
              </button>

              {directoryRows.length === 0 ? (
                <div className="px-3 py-4 text-xs text-gray-400">暂无文件</div>
              ) : (
                directoryRows.map((row) => {
                  if (row.type === 'folder') {
                    return (
                      <div
                        key={row.id}
                        className={`ui-row flex items-center border-b border-gray-100 ${
                          workspace.selectedFolderId === row.id ? 'bg-gray-100' : 'hover:bg-gray-50'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => handleToggleFolder(row.id)}
                          style={{ marginLeft: `${8 + row.depth * 18}px` }}
                          className="inline-flex h-6 w-5 shrink-0 items-center justify-center text-gray-400 hover:text-gray-600"
                          title={row.isCollapsed ? '展开目录' : '折叠目录'}
                        >
                          {row.hasChildren ? (
                            row.isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />
                          ) : (
                            <span className="h-3 w-3" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSelectFolder(row.id)}
                          onDoubleClick={() => handleToggleFolder(row.id)}
                          className="flex min-w-0 flex-1 items-center gap-1 py-2 pr-1 text-left text-xs text-gray-700"
                        >
                          <FolderOpen size={12} className="shrink-0" />
                          <span className="truncate">{row.name}</span>
                          <span className="shrink-0 text-[10px] text-gray-400">({row.fileCount})</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteFolder(row.id)}
                          className="ui-lift px-2 text-gray-400 hover:text-red-500"
                          title="删除目录"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={row.id}
                      className={`ui-row flex items-center border-b border-gray-100 ${
                        workspace.activeFileId === row.id ? 'bg-gray-100' : 'hover:bg-gray-50'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleSelectFile(row.id)}
                        style={{ paddingLeft: `${28 + row.depth * 18}px` }}
                        className="min-w-0 flex-1 py-2 pr-1 text-left text-xs text-gray-700"
                      >
                        <span className="truncate block">{row.name}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteFile(row.id)}
                        className="ui-lift px-2 text-gray-400 hover:text-red-500"
                        title="删除文件"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <div className="space-y-3 rounded-lg border border-gray-200 bg-gray-50 p-4 animate-fade-in-up">
            <div className="flex items-center gap-2 text-sm font-semibold text-gray-700">
              <Cloud size={16} className="text-gray-500" />
              WebDAV 同步
            </div>

            <input
              type="text"
              className="w-full px-3 py-2 border border-gray-200 rounded-lg focus:ring-2 focus:ring-gray-300 focus:border-gray-400 outline-none text-sm bg-white"
              placeholder="WebDAV 地址（示例：https://example.com/dav/notes）"
              value={webDavConfig.endpoint}
              onChange={(event) => updateWebDavConfig('endpoint', event.target.value)}
            />

            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                className="w-full px-3 py-2 border border-gray-200 rounded-lg focus:ring-2 focus:ring-gray-300 focus:border-gray-400 outline-none text-sm bg-white"
                placeholder="用户名"
                value={webDavConfig.username}
                onChange={(event) => updateWebDavConfig('username', event.target.value)}
              />
              <input
                type="password"
                className="w-full px-3 py-2 border border-gray-200 rounded-lg focus:ring-2 focus:ring-gray-300 focus:border-gray-400 outline-none text-sm bg-white"
                placeholder="密码"
                value={webDavConfig.password}
                onChange={(event) => updateWebDavConfig('password', event.target.value)}
              />
            </div>

            <input
              type="text"
              className="w-full px-3 py-2 border border-gray-200 rounded-lg focus:ring-2 focus:ring-gray-300 focus:border-gray-400 outline-none text-sm bg-white"
              placeholder="同步代理地址（留空走同域 /api；本地可填 http://127.0.0.1:8787）"
              value={syncProxyUrl}
              onChange={(event) => setSyncProxyUrl(event.target.value)}
            />

            <div className="flex gap-2">
              <button
                type="button"
                onClick={handlePullWorkspace}
                disabled={isCloudBusy}
                className="ui-lift inline-flex items-center gap-1 rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <ArrowDownToLine size={14} />
                拉取同步
              </button>
              <button
                type="button"
                onClick={handlePushWorkspace}
                disabled={isCloudBusy}
                className="ui-lift inline-flex items-center gap-1 rounded-lg bg-gray-900 px-3 py-2 text-xs font-medium text-white hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <ArrowUpToLine size={14} />
                推送同步
              </button>
            </div>

            <div className="text-[11px] leading-relaxed text-gray-400">
              同步文件：{WEBDAV_SYNC_FILE}（网页目录整体同步，不在 WebDAV 建子目录）
            </div>

            <div className="text-[11px] leading-relaxed text-gray-400">
              当前同步接口：{syncTargetLabel}
            </div>

            {lastSyncAt && (
              <div className="text-[11px] text-gray-500">最近同步：{lastSyncAt}</div>
            )}
          </div>

          <div className="space-y-4">
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-1">学习主题 / 书名</label>
              <input
                type="text"
                className="w-full px-3 py-2 border border-gray-200 rounded-lg focus:ring-2 focus:ring-gray-300 focus:border-gray-400 outline-none transition-all text-sm"
                placeholder="例如：《金字塔原理》第一章"
                value={data.title}
                onChange={(event) => handleInput('title', event.target.value)}
              />
            </div>
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-1">作者 / 来源</label>
              <input
                type="text"
                className="w-full px-3 py-2 border border-gray-200 rounded-lg focus:ring-2 focus:ring-gray-300 focus:border-gray-400 outline-none text-sm"
                placeholder="例如：巴巴拉·明托"
                value={data.author}
                onChange={(event) => handleInput('author', event.target.value)}
              />
            </div>
          </div>

          <hr className="border-gray-100" />

          <div className="space-y-6">
            {STEPS.map((step, index) => {
              const StepIcon = step.icon;
              return (
                <div
                  key={step.key}
                  className="group animate-fade-in-up"
                  style={{ animationDelay: `${120 + index * 40}ms` }}
                >
                  <div className="flex items-center gap-2 mb-2 text-gray-800">
                    <div className="p-1.5 bg-gray-100 text-gray-600 rounded-md">
                      <StepIcon size={16} />
                    </div>
                    <span className="font-semibold text-sm">{step.label}</span>
                  </div>
                  <p className="text-xs text-gray-400 mb-2 leading-relaxed">{step.hint}</p>
                  <textarea
                    className="w-full min-h-[120px] p-3 text-sm bg-gray-50 border border-transparent rounded-lg focus:bg-white focus:border-gray-400 focus:ring-2 focus:ring-gray-200 outline-none transition-all resize-y text-gray-700 leading-relaxed placeholder:text-gray-300"
                    placeholder={`在此输入${step.label.split('.')[1]}的内容...`}
                    value={data[step.key as keyof NoteData]}
                    onChange={(event) => handleInput(step.key as keyof NoteData, event.target.value)}
                  />
                </div>
              );
            })}
          </div>

          <div className="h-10"></div>
        </div>
      </div>

      <div className="flex-1 flex flex-col relative overflow-hidden bg-[#F3F4F6] animate-slide-in-right">
        <div className="h-16 px-8 flex-shrink-0 flex items-center justify-between">
          <div className="text-sm text-gray-500">
            <span className="font-medium text-gray-900">实时预览</span> · {activeFileName}
          </div>
          <div className="flex gap-3">
            <button
              onClick={() => handleExport('image')}
              disabled={isExporting}
              className="ui-lift flex items-center gap-2 px-4 py-2 bg-white border border-gray-200 text-gray-700 rounded-lg text-sm font-medium hover:bg-gray-50 hover:border-gray-300 transition-all shadow-sm active:scale-95 disabled:opacity-50"
            >
              <ImageIcon size={16} /> 存为长图
            </button>
            <button
              onClick={() => handleExport('pdf')}
              disabled={isExporting}
              className="ui-lift flex items-center gap-2 px-4 py-2 bg-gray-900 text-white rounded-lg text-sm font-medium hover:bg-gray-800 transition-all shadow-sm active:scale-95 disabled:opacity-50"
            >
              <Download size={16} /> 导出 PDF
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-8 flex justify-center custom-scrollbar">
          <div
            id="paper-preview"
            key={activeFile?.id}
            style={{
              width: '794px',
              minHeight: '1123px',
              backgroundColor: '#ffffff',
              boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 10px 10px -5px rgba(0, 0, 0, 0.04)',
              borderRadius: '2px',
              padding: '60px',
              boxSizing: 'border-box',
            }}
            className="animate-paper-pop origin-top transform scale-[0.6] md:scale-[0.7] lg:scale-[0.85] xl:scale-100 transition-transform duration-300"
          >
            <DocumentContent data={data} />
          </div>
        </div>
      </div>

      {notice && (
        <div
          className={`animate-toast-in fixed top-4 left-1/2 z-50 w-fit max-w-[92vw] -translate-x-1/2 rounded-lg border px-3 py-2 text-sm shadow-lg ${
            notice.type === 'error'
              ? 'border-red-200 bg-red-50 text-red-700'
              : notice.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : 'border-gray-200 bg-white text-gray-700'
          }`}
        >
          <div className="flex items-start gap-3">
            <span className="leading-relaxed">{notice.message}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="shrink-0 text-xs opacity-70 hover:opacity-100"
              aria-label="关闭提示"
            >
              ×
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function DocumentContent({ data }: { data: NoteData }) {
  const date = new Date().toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' });

  return (
    <div style={{ color: '#111827', fontFamily: 'sans-serif', height: '100%', display: 'flex', flexDirection: 'column', backgroundColor: '#ffffff' }}>
      <header style={{ borderBottom: '2px solid #111827', paddingBottom: '24px', marginBottom: '32px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: '16px' }}>
          <span style={{ fontSize: '12px', fontWeight: 'bold', letterSpacing: '0.08em', color: '#9ca3af' }}>SQ3R 阅读笔记</span>
          <span style={{ fontSize: '12px', fontWeight: 'bold', color: '#9ca3af' }}>{date}</span>
        </div>
        <h1 style={{ fontSize: '34px', fontWeight: '700', color: '#111827', lineHeight: '1.3', marginBottom: '12px', wordBreak: 'break-word' }}>
          {data.title || '未命名主题'}
        </h1>
        <div style={{ fontSize: '14px', fontWeight: '500', color: '#6b7280' }}>
          <span style={{ marginRight: '8px' }}>作者/来源：</span>
          <span style={{ color: '#111827' }}>{data.author || '未填写'}</span>
        </div>
      </header>

      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '32px' }}>
        {STEPS.map((step, index) => {
          const content = data[step.key as keyof NoteData];
          return (
            <section key={step.key} style={{ display: 'flex', gap: '24px' }}>
              <div style={{ flexShrink: 0, width: '48px', paddingTop: '4px' }}>
                <span style={{ display: 'block', fontSize: '24px', fontWeight: 'bold', color: '#e5e7eb', userSelect: 'none' }}>{index + 1}</span>
              </div>
              <div style={{ flex: 1 }}>
                <h3 style={{ fontSize: '14px', fontWeight: '700', color: '#374151', letterSpacing: '0.02em', marginBottom: '8px', userSelect: 'none' }}>
                  {step.label.split('.')[1]}
                </h3>
                <div style={{ fontSize: '16px', lineHeight: '1.75', color: '#1f2937', whiteSpace: 'pre-wrap', minHeight: '1.5em' }}>
                  {content || <span style={{ color: '#d1d5db', fontStyle: 'italic', userSelect: 'none' }}>...</span>}
                </div>
              </div>
            </section>
          );
        })}
      </div>

      <footer style={{ marginTop: '48px', paddingTop: '24px', borderTop: '1px solid #f3f4f6', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '12px', color: '#9ca3af', userSelect: 'none' }}>
        <span>SQ3R 学习笔记</span>
        <span>第 1 页</span>
      </footer>
    </div>
  );
}
