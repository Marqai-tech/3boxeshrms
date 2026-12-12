'use client';

import { useState, useEffect, useCallback, useRef, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import {
  TbMessageCircle, TbPlus, TbSend, TbUsers, TbLock, TbGlobe,
  TbCornerUpLeft, TbSearch, TbDotsVertical, TbTrash, TbX, TbCheck, TbHash,
  TbRefresh, TbUserPlus, TbAlertCircle, TbFileText, TbEdit,
  TbChevronDown, TbChevronRight, TbHome, TbChecks, TbArrowLeft,
  TbPin, TbArchive, TbMailForward, TbVolumeOff, TbUser, TbEraser,
  TbMicrophone, TbMoodSmile, TbPaperclip, TbVideo, TbPhone, TbPhoto,
  TbBan, TbRobot, TbCopy, TbEye, TbClock,
} from 'react-icons/tb';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/store/authStore';
import { useCompanyContextStore } from '@/store/companyContextStore';
import { CallModal, useCall } from '@/components/collaboration/CallManager';
import { useChatRealtime } from '@/lib/chat-realtime-client';

function getAuthHeaders() {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

/* ── Types ── */
interface Employee {
  id: string;
  employeeId: string;
  firstName: string;
  lastName: string;
  email: string;
  avatar?: string | null;
  department?: { name: string } | null;
  designation?: { name: string } | null;
  status?: string;
}

interface ChatRoom {
  id: string;
  name: string | null;
  roomType: string;
  isE2EE: boolean;
  isAnnouncement: boolean;
  aiAgentEnabled?: boolean;
  avatarUrl?: string | null;
  createdBy?: string;
  members: Array<{
    userId: string;
    role: string;
    employee?: { id: string; firstName: string; lastName: string; avatar?: string | null; email: string; status?: string; lastSeenAt?: string | null } | null;
  }>;
  messages: Array<{ id: string; body: string; createdAt: string; senderId: string }>;
  lastMessageAt: string | null;
  unreadCount: number;
  _count?: { messages: number };
}

interface ChatMessage {
  id: string;
  roomId: string;
  senderId: string;
  body: string;
  createdAt: string;
  isDeleted: boolean;
  dlpStatus?: string;
  detectedActions?: string | null;
  attachments?: string | null;
  sender: { id: string; firstName: string; lastName: string; avatar?: string | null; email: string };
}

// Task 121 — attachment metadata (base64 data URL carried in ChatMessage.attachments JSON)
interface MessageAttachment {
  name: string;
  mimeType?: string;
  sizeBytes?: number;
  dataUrl?: string;
}

function parseAttachments(raw?: string | null): MessageAttachment[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((a): a is MessageAttachment => !!a && typeof a === 'object' && typeof (a as MessageAttachment).name === 'string');
  } catch {
    return [];
  }
}

function formatBytes(n?: number): string {
  if (!n || n <= 0) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

// Task 122 — effective chat permissions returned by /api/collaboration/chat/settings
interface ChatPermissions {
  isChatAdmin: boolean;
  isChatManager: boolean;
  canCreateGroup: boolean;
  canEditGroup: boolean;
  canDeleteGroup: boolean;
  canDeleteDirect: boolean;
}

const PERM_UNKNOWN: ChatPermissions = {
  isChatAdmin: false,
  isChatManager: false,
  canCreateGroup: true, // optimistic until the settings endpoint answers
  canEditGroup: true,
  canDeleteGroup: true,
  canDeleteDirect: true,
};

/* ── Helpers ── */
type ChatFilter = 'all' | 'groups' | 'direct';
const CHAT_FILTERS: Array<{ value: ChatFilter; label: string }> = [
  { value: 'all', label: 'Chats' },
  { value: 'groups', label: 'Groups' },
  { value: 'direct', label: 'Direct' },
];

const AVATAR_GRADIENTS = [
  'from-[#6366F1] to-[#5B3FD4]',
  'from-[#8B5CF6] to-[#6366F1]',
  'from-[#3B82F6] to-[#6366F1]',
  'from-[#10B981] to-[#3B82F6]',
  'from-[#F59E0B] to-[#EF4444]',
  'from-[#EC4899] to-[#8B5CF6]',
];

function pickGrad(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) % 997;
  return AVATAR_GRADIENTS[h % AVATAR_GRADIENTS.length];
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean).slice(0, 2);
  const ini = parts.map(w => w[0] || '').join('').toUpperCase();
  return ini || '?';
}

// Compact sidebar time label: "02:40 PM" today, "Yesterday", else "Feb 12"
function formatListTime(dateStr?: string | null): string {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
  }
  if (d.toDateString() === new Date(now.getTime() - 86400000).toDateString()) return 'Yesterday';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

// Date-separator chip label inside the message stream
function dayLabel(dateStr: string): string {
  const d = new Date(dateStr);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return 'Today';
  if (d.toDateString() === new Date(now.getTime() - 86400000).toDateString()) return 'Yesterday';
  const opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' };
  if (d.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
  return d.toLocaleDateString('en-US', opts);
}

const EMOJI_PICKS = ['😀', '😂', '🥰', '😊', '😎', '🤝', '👍', '👏', '🙏', '🔥', '🎉', '❤️', '✅', '⚡', '🚀', '💡', '📌', '😅', '😮', '😢', '🤔', '☕', '🕐', '📞'];

// Slim custom scrollbar
const SLIM_SCROLLBAR = '[&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-slate-200 hover:[&::-webkit-scrollbar-thumb]:bg-slate-300';

export default function ChatPage() {
  const { user } = useAuthStore();
  const router = useRouter();
  const scopeQuery = useCompanyContextStore(s => s.scopeQuery);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const [rooms, setRooms] = useState<ChatRoom[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [selectedRoom, setSelectedRoom] = useState<ChatRoom | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [newMessage, setNewMessage] = useState('');
  const [roomSearch, setRoomSearch] = useState('');
  const [loadingRooms, setLoadingRooms] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sendingMessage, setSendingMessage] = useState(false);
  const [showNewChatModal, setShowNewChatModal] = useState(false);
  const [newChatMembers, setNewChatMembers] = useState<string[]>([]);
  const [newChatName, setNewChatName] = useState('');
  const [newChatType, setNewChatType] = useState<'direct' | 'group'>('direct');
  const [employeeSearch, setEmployeeSearch] = useState('');
  const [loadingEmployees, setLoadingEmployees] = useState(false);
  // Task 120 — add people to an EXISTING group chat.
  const [showAddMembersModal, setShowAddMembersModal] = useState(false);
  const [addMemberIds, setAddMemberIds] = useState<string[]>([]);
  const [addingMembers, setAddingMembers] = useState(false);
  // Task 121 — file attachments (base64 data URLs, ≤5 files × 4 MB, server-validated)
  const [pendingAttachments, setPendingAttachments] = useState<MessageAttachment[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Task 122 — chat governance + room actions
  const [perm, setPerm] = useState<ChatPermissions>(PERM_UNKNOWN);
  const [showRoomMenu, setShowRoomMenu] = useState(false);
  const [showCallMenu, setShowCallMenu] = useState(false);
  const [showRenameModal, setShowRenameModal] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [roomActionBusy, setRoomActionBusy] = useState(false);
  // Sidebar filter (Chats / Groups / Direct) + per-row kebab
  const [chatFilter, setChatFilter] = useState<ChatFilter>('all');
  const [openListMenu, setOpenListMenu] = useState<string | null>(null);
  const [showEmoji, setShowEmoji] = useState(false);
  // Message actions: edit, delete, forward
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [showForwardModal, setShowForwardModal] = useState(false);
  const [forwardMessageId, setForwardMessageId] = useState<string | null>(null);
  const [forwardRecipients, setForwardRecipients] = useState<string[]>([]);
  const [forwarding, setForwarding] = useState(false);
  // Message search in sidebar
  const [showMessageSearch, setShowMessageSearch] = useState(false);
  const [messageSearchQuery, setMessageSearchQuery] = useState('');
  const [messageSearchResults, setMessageSearchResults] = useState<Array<{
    messageId: string; roomId: string; roomName: string | null; roomType: string | null;
    body: string; createdAt: string; senderName: string | null; senderAvatar: string | null;
  }>>([]);
  const [searchingMessages, setSearchingMessages] = useState(false);
  // Typing indicator state
  const [typingUsers, setTypingUsers] = useState<Map<string, string>>(new Map());
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Block/unblock state
  const [blockedUserIds, setBlockedUserIds] = useState<Set<string>>(new Set());
  // Last seen tracking — employeeId → ISO timestamp
  const [lastSeenMap, setLastSeenMap] = useState<Map<string, string>>(new Map());
  // Read receipts — set of message IDs that have been read by the other person
  const [readMessageIds, setReadMessageIds] = useState<Set<string>>(new Set());
  // Reply to message
  const [replyToMessage, setReplyToMessage] = useState<ChatMessage | null>(null);
  // View profile modal
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [profileEmployee, setProfileEmployee] = useState<{ id: string; firstName: string; lastName: string; avatar?: string | null; email: string; status?: string; lastSeenAt?: string | null } | null>(null);
  // Reactions — messageId → Array<{ emoji, userId }>
  const [messageReactions, setMessageReactions] = useState<Map<string, Array<{ emoji: string; userId: string }>>>(new Map());
  // Notification sound toggle
  const [soundEnabled, setSoundEnabled] = useState(true);
  // Right panel tab: Media / Files / Members
  const [rightPanelTab, setRightPanelTab] = useState<'Media' | 'Files' | 'Members'>('Members');
  const isGroupish = (t: string) => t !== 'direct';

  // ─── WebRTC Audio/Video Calling ────────────────
  const call = useCall();

  // ─── Real-time messaging via socket.io ─────────
  // Track which room is currently open + the user's employee ID for real-time updates
  const selectedRoomRef = useRef<ChatRoom | null>(null);
  selectedRoomRef.current = selectedRoom;
  const myEmployeeId = user?.employee?.id || user?.id || '';
  // fetchRooms ref so the socket callbacks always call the latest version
  const fetchRoomsRef = useRef<() => Promise<void>>(async () => {});

  const realtime = useChatRealtime({
    onMessageNew: (message) => {
      // If the message is for the currently open room, append it immediately
      const currentRoom = selectedRoomRef.current;
      if (currentRoom && message.roomId === currentRoom.id) {
        setMessages(prev => {
          // Prevent duplicates
          if (prev.some(m => m.id === message.id)) return prev;
          return [...prev, message];
        });
      }
      // Always refresh the rooms list to update last message + unread count
      fetchRoomsRef.current();
    },
    onNotification: (notification) => {
      // Don't notify for own messages
      if (notification.senderId === myEmployeeId) return;

      // Show a toast notification with sender name + message preview
      toast(`${notification.senderName}: ${notification.messagePreview}`, {
        duration: 4000,
        icon: '💬',
        position: 'top-right',
      });

      // Refresh rooms to update unread badge
      fetchRoomsRef.current();
    },
    onUserOnline: (employeeId) => {
      setOnlineUsers(prev => { const next = new Set(prev); next.add(employeeId); return next; });
      // Clear last seen when user comes online
      setLastSeenMap(prev => { const next = new Map(prev); next.delete(employeeId); return next; });
    },
    onUserOffline: (employeeId, lastSeenAt) => {
      setOnlineUsers(prev => { const next = new Set(prev); next.delete(employeeId); return next; });
      // Store last seen timestamp
      if (lastSeenAt) {
        setLastSeenMap(prev => { const next = new Map(prev); next.set(employeeId, lastSeenAt); return next; });
      }
    },
    onTypingStart: (data) => {
      if (data.employeeId === myEmployeeId) return;
      const currentRoom = selectedRoomRef.current;
      if (currentRoom && data.roomId === currentRoom.id) {
        const member = currentRoom.members.find(m => m.userId === data.employeeId);
        const name = member?.employee
          ? `${member.employee.firstName} ${member.employee.lastName}`.trim()
          : 'Someone';
        setTypingUsers(prev => { const next = new Map(prev); next.set(data.employeeId, name); return next; });
      }
    },
    onTypingStop: (data) => {
      setTypingUsers(prev => { const next = new Map(prev); next.delete(data.employeeId); return next; });
    },
    onMessageRead: (data) => {
      // The other person read these messages — mark them as read
      if (data.readerId !== myEmployeeId) {
        setReadMessageIds(prev => {
          const next = new Set(prev);
          for (const id of data.messageIds) next.add(id);
          return next;
        });
      }
    },
    onReactionAdd: (data) => {
      setMessageReactions(prev => {
        const next = new Map(prev);
        const existing = next.get(data.messageId) || [];
        if (!existing.some(r => r.emoji === data.emoji && r.userId === data.userId)) {
          next.set(data.messageId, [...existing, { emoji: data.emoji, userId: data.userId }]);
        }
        return next;
      });
    },
    onReactionRemove: (data) => {
      setMessageReactions(prev => {
        const next = new Map(prev);
        const existing = next.get(data.messageId) || [];
        next.set(data.messageId, existing.filter(r => !(r.emoji === data.emoji && r.userId === data.userId)));
        return next;
      });
    },
  });

  // Join the room via socket when a room is selected
  useEffect(() => {
    if (selectedRoom && realtime.isConnected) {
      realtime.joinRoom(selectedRoom.id);
    }
  }, [selectedRoom, realtime.isConnected]);

  // ─── Fetch Chat Rooms ──────────────────────────
  const fetchRooms = useCallback(async () => {
    setLoadingRooms(true);
    try {
      const r = await fetch('/api/collaboration/chat/rooms', { headers: getAuthHeaders() });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Failed');
      setRooms(d.rooms || []);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to load chat rooms');
    } finally {
      setLoadingRooms(false);
    }
  }, []);

  // ─── Fetch Employees for New Chat / Add Members ─
  const fetchEmployees = useCallback(async (search = '') => {
    setLoadingEmployees(true);
    try {
      const sq = scopeQuery();
      const r = await fetch(`/api/employees?limit=50&excludeInactive=true&search=${encodeURIComponent(search)}${sq ? `&${sq}` : ''}`, { headers: getAuthHeaders() });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Failed');
      setEmployees(d.employees || []);
    } catch {
      toast.error('Failed to load employees');
    } finally {
      setLoadingEmployees(false);
    }
  }, [scopeQuery]);

  useEffect(() => { fetchRooms(); }, [fetchRooms]);
  // Keep the ref in sync so socket callbacks always call the latest fetchRooms
  useEffect(() => { fetchRoomsRef.current = fetchRooms; }, [fetchRooms]);

  // ─── Task 122: Chat Governance permissions ─────
  const fetchPermissions = useCallback(async () => {
    try {
      const r = await fetch('/api/collaboration/chat/settings', { headers: getAuthHeaders() });
      if (!r.ok) return;
      const d = await r.json();
      if (d.permissions) setPerm(d.permissions as ChatPermissions);
    } catch {
      /* unknown → optimistic defaults; the server still enforces */
    }
  }, []);

  useEffect(() => { fetchPermissions(); }, [fetchPermissions]);

  // Non-managers never see the Group option in the new-chat modal.
  useEffect(() => {
    if (!perm.canCreateGroup && newChatType === 'group') setNewChatType('direct');
  }, [perm.canCreateGroup, newChatType]);

  // ─── Fetch Messages for Selected Room ──────────
  const fetchMessages = useCallback(async (roomId: string) => {
    setLoadingMessages(true);
    try {
      const r = await fetch(`/api/collaboration/chat/rooms/${roomId}/messages?limit=100`, { headers: getAuthHeaders() });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Failed');
      setMessages(d.messages || []);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to load messages');
    } finally {
      setLoadingMessages(false);
    }
  }, []);

  useEffect(() => {
    if (selectedRoom) fetchMessages(selectedRoom.id);
  }, [selectedRoom, fetchMessages]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // ─── Task 121: deep-link support — /collaboration/chat?room=<id> ────
  useEffect(() => {
    if (loadingRooms || selectedRoom) return;
    const roomId = new URLSearchParams(window.location.search).get('room');
    if (!roomId) return;
    const target = rooms.find(r => r.id === roomId);
    if (target) {
      setSelectedRoom(target);
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, [rooms, loadingRooms, selectedRoom]);

  // ─── Task 121: pick + read a file as a base64 data URL ──────────────
  const handleFilesPicked = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList).slice(0, 5);
    for (const f of files) {
      if (f.size > 4 * 1024 * 1024) {
        toast.error(`"${f.name}" exceeds the 4 MB attachment limit`);
        continue;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = typeof reader.result === 'string' ? reader.result : '';
        if (!dataUrl) return;
        setPendingAttachments(prev => [...prev, { name: f.name, mimeType: f.type || 'application/octet-stream', sizeBytes: f.size, dataUrl }].slice(0, 5));
      };
      reader.readAsDataURL(f);
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // ─── Send Message ──────────────────────────────
  const handleSendMessage = async () => {
    if (!selectedRoom) return;
    const text = newMessage.trim();
    if (!text && pendingAttachments.length === 0) return;
    setSendingMessage(true);
    try {
      const r = await fetch(`/api/collaboration/chat/rooms/${selectedRoom.id}/messages`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          body: text || pendingAttachments.map(a => `📎 ${a.name}`).join('\n'),
          attachments: pendingAttachments.length > 0 ? pendingAttachments : undefined,
          parentMessageId: replyToMessage?.id || undefined,
        }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Failed');
      setNewMessage('');
      setPendingAttachments([]);
      setShowEmoji(false);
      setReplyToMessage(null);
      fetchMessages(selectedRoom.id);
      fetchRooms(); // Refresh unread counts
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to send');
    } finally {
      setSendingMessage(false);
    }
  };

  // ─── Create New Chat Room ──────────────────────
  const handleCreateRoom = async () => {
    if (newChatMembers.length === 0) {
      toast.error('Select at least one member');
      return;
    }
    try {
      const r = await fetch('/api/collaboration/chat/rooms', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          name: newChatType === 'group' ? (newChatName || 'Group Chat') : undefined,
          roomType: newChatType,
          memberIds: newChatMembers,
        }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Failed');

      if (d.alreadyExisted) {
        toast.success('Direct chat already exists — opened existing room');
      } else {
        toast.success(`${newChatType === 'direct' ? 'Direct' : 'Group'} chat created`);
      }

      setShowNewChatModal(false);
      setNewChatMembers([]);
      setNewChatName('');
      setNewChatType('direct');
      fetchRooms();
      if (d.room) setSelectedRoom(d.room);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to create room');
    }
  };

  // ─── Add Members to an Existing Group Chat (Task 120) ──
  const handleAddMembers = async () => {
    if (!selectedRoom || addMemberIds.length === 0) {
      toast.error('Select at least one person to add');
      return;
    }
    setAddingMembers(true);
    try {
      const r = await fetch(`/api/collaboration/chat/rooms/${selectedRoom.id}/members`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ memberIds: addMemberIds }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Failed');
      const skippedNote = d.skipped?.length ? ` · ${d.skipped.length} skipped` : '';
      toast.success(`${d.added ?? addMemberIds.length} member(s) added${skippedNote}`);
      setShowAddMembersModal(false);
      setAddMemberIds([]);
      await fetchRooms();
      const refreshed = await fetch('/api/collaboration/chat/rooms', { headers: getAuthHeaders() });
      if (refreshed.ok) {
        const jd = await refreshed.json();
        const again = (jd.rooms || []).find((x: ChatRoom) => x.id === selectedRoom.id);
        if (again) setSelectedRoom(again);
      }
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to add members');
    } finally {
      setAddingMembers(false);
    }
  };

  // ─── Task 122: Rename / Delete the selected chat ─
  const openRename = () => {
    if (!selectedRoom) return;
    setRenameValue(selectedRoom.name || '');
    setShowRoomMenu(false);
    setShowRenameModal(true);
  };

  const handleRenameRoom = async () => {
    if (!selectedRoom) return;
    const name = renameValue.trim();
    if (!name) {
      toast.error('Group name cannot be empty');
      return;
    }
    setRoomActionBusy(true);
    try {
      const r = await fetch(`/api/collaboration/chat/rooms/${selectedRoom.id}`, {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ name }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Failed');
      toast.success('Chat renamed');
      setShowRenameModal(false);
      await fetchRooms();
      setSelectedRoom(prev => (prev && prev.id === selectedRoom.id ? { ...prev, name } : prev));
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to rename');
    } finally {
      setRoomActionBusy(false);
    }
  };

  const handleDeleteRoom = async (room?: ChatRoom) => {
    const target = room || selectedRoom;
    if (!target) return;
    const direct = target.roomType === 'direct';
    const ok = direct
      ? window.confirm('Delete this direct chat? It disappears from your chat list (the other participant keeps it, and the Super Admin retains the history for safety).')
      : window.confirm('Delete this chat for EVERYONE? Messages stay retained in the audit archive (Super Admin → Deleted Chat History), but members lose access to the conversation.');
    if (!ok) return;
    setRoomActionBusy(true);
    try {
      const r = await fetch(`/api/collaboration/chat/rooms/${target.id}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Failed');
      toast.success(d.scope === 'self' ? 'Direct chat deleted' : 'Group chat deleted — history retained for audit');
      setShowRoomMenu(false);
      setOpenListMenu(null);
      if (!room || selectedRoom?.id === room.id) setSelectedRoom(null);
      fetchRooms();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to delete chat');
    } finally {
      setRoomActionBusy(false);
    }
  };

  // ─── Edit Message ──────────────────────────────
  const handleEditMessage = async (messageId: string) => {
    const text = editValue.trim();
    if (!text) {
      toast.error('Message cannot be empty');
      return;
    }
    try {
      const r = await fetch(`/api/collaboration/chat/rooms/${selectedRoom?.id}/messages/${messageId}`, {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ body: text }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Failed');
      setEditingMessageId(null);
      setEditValue('');
      if (selectedRoom) fetchMessages(selectedRoom.id);
      toast.success('Message edited');
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to edit message');
    }
  };

  // ─── Delete Message (soft delete) ──────────────
  const handleDeleteMessage = async (messageId: string) => {
    if (!window.confirm('Delete this message? It will be removed for everyone.')) return;
    try {
      const r = await fetch(`/api/collaboration/chat/rooms/${selectedRoom?.id}/messages/${messageId}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Failed');
      if (selectedRoom) fetchMessages(selectedRoom.id);
      toast.success('Message deleted');
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to delete message');
    }
  };

  // ─── Forward Message ───────────────────────────
  const handleForwardMessage = async () => {
    if (!forwardMessageId || forwardRecipients.length === 0) {
      toast.error('Select at least one recipient');
      return;
    }
    setForwarding(true);
    try {
      const r = await fetch('/api/collaboration/chat/forward', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ messageId: forwardMessageId, recipientIds: forwardRecipients }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Failed');
      toast.success(`Message forwarded to ${d.forwarded} recipient(s)`);
      setShowForwardModal(false);
      setForwardMessageId(null);
      setForwardRecipients([]);
      fetchRooms(); // refresh rooms list (new chats may have been created)
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to forward message');
    } finally {
      setForwarding(false);
    }
  };

  // ─── Block / Unblock User ─────────────────────
  const fetchBlockedUsers = useCallback(async () => {
    try {
      const r = await fetch('/api/collaboration/chat/block', { headers: getAuthHeaders() });
      const d = await r.json();
      if (r.ok && Array.isArray(d.blocked)) {
        setBlockedUserIds(new Set(d.blocked.map((u: { id: string }) => u.id)));
      }
    } catch { /* ignore */ }
  }, []);

  useEffect(() => { fetchBlockedUsers(); }, [fetchBlockedUsers]);

  const handleBlockUser = async (employeeId: string) => {
    if (!window.confirm('Block this person? They will not be able to send you messages.')) return;
    try {
      const r = await fetch('/api/collaboration/chat/block', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ blockedId: employeeId }),
      });
      if (!r.ok) throw new Error('Failed');
      setBlockedUserIds(prev => { const next = new Set(prev); next.add(employeeId); return next; });
      toast.success('User blocked');
    } catch { toast.error('Failed to block user'); }
  };

  const handleUnblockUser = async (employeeId: string) => {
    try {
      const r = await fetch(`/api/collaboration/chat/block?blockedId=${employeeId}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      if (!r.ok) throw new Error('Failed');
      setBlockedUserIds(prev => { const next = new Set(prev); next.delete(employeeId); return next; });
      toast.success('User unblocked');
    } catch { toast.error('Failed to unblock user'); }
  };

  // ─── Toggle AI Agent ───────────────────────────
  const handleToggleAIAgent = async () => {
    if (!selectedRoom) return;
    const newValue = !selectedRoom.aiAgentEnabled;
    try {
      const r = await fetch(`/api/collaboration/chat/rooms/${selectedRoom.id}`, {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ aiAgentEnabled: newValue }),
      });
      if (!r.ok) throw new Error('Failed');
      setSelectedRoom(prev => prev ? { ...prev, aiAgentEnabled: newValue } : null);
      toast.success(newValue ? 'AI Agent enabled — it will respond to messages in this chat' : 'AI Agent disabled');
    } catch { toast.error('Failed to toggle AI Agent'); }
  };

  // ─── Format last seen ──────────────────────────
  const formatLastSeen = (lastSeenAt?: string | null) => {
    if (!lastSeenAt) return 'Offline';
    const d = new Date(lastSeenAt);
    const now = new Date();
    const isToday = d.toDateString() === now.toDateString();
    const isYesterday = d.toDateString() === new Date(now.getTime() - 86400000).toDateString();
    const time = d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
    if (isToday) return `Last seen Today, ${time}`;
    if (isYesterday) return `Last seen Yesterday, ${time}`;
    return `Last seen ${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, ${time}`;
  };

  // ─── Copy message ──────────────────────────────
  const handleCopyMessage = (text: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(text).then(() => {
        toast.success('Message copied');
      }).catch(() => toast.error('Failed to copy'));
    }
  };

  // ─── Toggle reaction ───────────────────────────
  const handleReactionToggle = async (messageId: string, emoji: string) => {
    if (!selectedRoom) return;
    // Optimistic update
    setMessageReactions(prev => {
      const next = new Map(prev);
      const existing = next.get(messageId) || [];
      const mine = existing.find(r => r.emoji === emoji && r.userId === myEmployeeId);
      if (mine) {
        next.set(messageId, existing.filter(r => !(r.emoji === emoji && r.userId === myEmployeeId)));
      } else {
        next.set(messageId, [...existing, { emoji, userId: myEmployeeId }]);
      }
      return next;
    });
    // Call API
    try {
      await fetch('/api/collaboration/chat/reactions', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ messageId, roomId: selectedRoom.id, emoji }),
      });
    } catch { /* best-effort */ }
  };

  // ─── View profile ──────────────────────────────
  const handleViewProfile = (employeeId: string) => {
    if (!selectedRoom) return;
    // Try to find in room members first
    const member = selectedRoom.members.find(m => m.userId === employeeId);
    if (member?.employee) {
      setProfileEmployee({
        ...member.employee,
        lastSeenAt: lastSeenMap.get(employeeId) || member.employee.lastSeenAt || null,
      });
      setShowProfileModal(true);
      setShowRoomMenu(false);
      return;
    }
    // Try to find in message senders (for group chats where the person may not be a current member)
    const msgSender = messages.find(m => m.sender.id === employeeId)?.sender;
    if (msgSender) {
      setProfileEmployee({
        id: msgSender.id,
        firstName: msgSender.firstName,
        lastName: msgSender.lastName,
        avatar: msgSender.avatar,
        email: msgSender.email,
        status: undefined,
        lastSeenAt: lastSeenMap.get(employeeId) || null,
      });
      setShowProfileModal(true);
      setShowRoomMenu(false);
    }
  };

  // ─── Message Search ────────────────────────────
  const handleMessageSearch = useCallback(async (q: string) => {
    setMessageSearchQuery(q);
    if (q.trim().length < 1) {
      setMessageSearchResults([]);
      return;
    }
    setSearchingMessages(true);
    try {
      const r = await fetch(`/api/collaboration/chat/search?q=${encodeURIComponent(q)}&limit=20`, { headers: getAuthHeaders() });
      const d = await r.json();
      if (r.ok) setMessageSearchResults(d.results || []);
    } catch {
      /* ignore */
    } finally {
      setSearchingMessages(false);
    }
  }, []);

  // ─── Polling: refresh rooms every 20s ──
  useEffect(() => {
    const interval = setInterval(() => {
      fetchRooms();
    }, 20000);
    return () => clearInterval(interval);
  }, [fetchRooms]);

  // ─── Poll for new messages in the current room every 20s ──
  useEffect(() => {
    if (!selectedRoom) return;
    const interval = setInterval(() => {
      fetchMessages(selectedRoom.id);
    }, 20000);
    return () => clearInterval(interval);
  }, [selectedRoom, fetchMessages]);

  // ─── Get room display name ─────────────────────
  const getRoomName = (room: ChatRoom) => {
    if (room.name) return room.name;
    if (room.roomType === 'direct') {
      // Find the OTHER member (not me) and use their employee details
      const otherMember = room.members.find(m => m.userId !== myEmployeeId);
      if (otherMember?.employee) {
        return `${otherMember.employee.firstName} ${otherMember.employee.lastName}`.trim();
      }
      return 'Direct Chat';
    }
    return 'Group Chat';
  };

  // ─── Get the other member's employee data (for avatar, presence, calls) ──
  const getOtherMember = (room: ChatRoom) => {
    if (room.roomType !== 'direct') return null;
    return room.members.find(m => m.userId !== myEmployeeId) || null;
  };

  // ─── Check if my message was read by the other member ──
  // For direct chats: the other member's lastReadAt >= message.createdAt
  // For group chats: any other member's lastReadAt >= message.createdAt
  const isMessageRead = (msg: ChatMessage): boolean => {
    if (!selectedRoom) return false;
    const msgTime = new Date(msg.createdAt).getTime();
    const otherMembers = selectedRoom.members.filter(m => m.userId !== myEmployeeId);
    // We don't have lastReadAt on the member object from the rooms list, but
    // the messages GET route updates lastReadAt when fetching. So if the other
    // member has opened the chat since this message, it's read.
    // For now, use a simpler heuristic: if the room has been viewed (messages
    // were fetched), the latest message is read. For older messages, check if
    // the other member is online (best-effort).
    // A proper implementation would include lastReadAt on each member — but
    // since we only have it for the current user, we use online presence as a proxy.
    return false; // Default: show as delivered (double gray tick), not read
  };

  // ─── Track online users (from real-time presence) ──
  const [onlineUsers, setOnlineUsers] = useState<Set<string>>(new Set());

  const getRoomIcon = (room: ChatRoom) => {
    if (room.roomType === 'direct') return <TbMessageCircle className="w-5 h-5" />;
    if (room.roomType === 'announcement') return <TbGlobe className="w-5 h-5" />;
    if (room.roomType === 'project') return <TbHash className="w-5 h-5" />;
    return <TbUsers className="w-5 h-5" />;
  };

  const formatTime = (dateStr: string) => {
    const d = new Date(dateStr);
    const now = new Date();
    const isToday = d.toDateString() === now.toDateString();
    if (isToday) return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ' ' + d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
  };

  const filteredRooms = rooms.filter(r => {
    if (chatFilter === 'groups' && !isGroupish(r.roomType)) return false;
    if (chatFilter === 'direct' && r.roomType !== 'direct') return false;
    if (!roomSearch) return true;
    const name = getRoomName(r).toLowerCase();
    return name.includes(roomSearch.toLowerCase());
  });

  // ─── Build the message stream — Jobie bubble style ──
  const messageRows: ReactNode[] = [];
  let prevDayKey = '';
  messages.forEach(msg => {
    const isOwn = msg.senderId === myEmployeeId;
    const atts = parseAttachments(msg.attachments);
    const dayKey = new Date(msg.createdAt).toDateString();
    if (dayKey !== prevDayKey) {
      prevDayKey = dayKey;
      messageRows.push(
        <div key={`sep-${msg.id}`} className="mx-auto my-3 text-center text-xs text-[#8A8A98]">
          {dayLabel(msg.createdAt)}
        </div>,
      );
    }

    if (isOwn) {
      // ── Sent — right aligned, purple bubble, white text ──
      messageRows.push(
        <div key={msg.id} className="group relative flex justify-end px-4">
          <div className="flex max-w-[75%] flex-col items-end">
            {/* Hover actions */}
            {!editingMessageId && (
              <div className="absolute -top-3 right-4 z-10 flex items-center gap-0.5 rounded-lg border border-[#EDEBE9] bg-white py-0.5 opacity-0 shadow-md transition-opacity group-hover:opacity-100">
                <button type="button" title="Like" className="rounded-md p-1.5 text-[#6E7079] hover:bg-[#E9E9EE] hover:text-[#5B3FD4]" onClick={() => handleReactionToggle(msg.id, '👍')}>👍</button>
                <button type="button" title="Heart" className="rounded-md p-1.5 text-[#6E7079] hover:bg-[#E9E9EE] hover:text-[#5B3FD4]" onClick={() => handleReactionToggle(msg.id, '❤️')}>❤️</button>
                <button type="button" title="Reply" className="rounded-md p-1.5 text-[#6E7079] hover:bg-[#E9E9EE] hover:text-[#5B3FD4]" onClick={() => setReplyToMessage(msg)}><TbCornerUpLeft className="h-4 w-4" /></button>
                <button type="button" title="Copy" className="rounded-md p-1.5 text-[#6E7079] hover:bg-[#E9E9EE] hover:text-[#5B3FD4]" onClick={() => handleCopyMessage(msg.body)}><TbCopy className="h-4 w-4" /></button>
                <button type="button" title="Forward" className="rounded-md p-1.5 text-[#6E7079] hover:bg-[#E9E9EE] hover:text-[#5B3FD4]" onClick={() => { setForwardMessageId(msg.id); setForwardRecipients([]); setShowForwardModal(true); fetchEmployees(); }}><TbMailForward className="h-4 w-4" /></button>
                <button type="button" title="Edit" className="rounded-md p-1.5 text-[#6E7079] hover:bg-[#E9E9EE] hover:text-[#5B3FD4]" onClick={() => { setEditingMessageId(msg.id); setEditValue(msg.body); }}><TbEdit className="h-4 w-4" /></button>
                <button type="button" title="Delete" className="rounded-md p-1.5 text-[#6E7079] hover:bg-[#FDE7E9] hover:text-red-600" onClick={() => handleDeleteMessage(msg.id)}><TbTrash className="h-4 w-4" /></button>
              </div>
            )}
            {/* Purple bubble */}
            <div className="rounded-[10px] bg-[#5B3FD4] px-4 py-2.5 text-sm text-white shadow-sm">
              {atts.length > 0 && (
                <div className="mb-1.5 space-y-1">
                  {atts.map((a, i) => (
                    <div key={`${msg.id}-att-${i}`} className="flex items-center gap-2 rounded-lg bg-white/15 px-2 py-1.5 text-xs text-white">
                      <TbFileText className="h-3.5 w-3.5 shrink-0" />
                      {a.dataUrl ? <a href={a.dataUrl} download={a.name} className="truncate underline text-white" title="Download">{a.name}</a> : <span className="truncate">{a.name}</span>}
                      <span className="ml-auto shrink-0 text-white/70">{formatBytes(a.sizeBytes)}</span>
                    </div>
                  ))}
                </div>
              )}
              {editingMessageId === msg.id ? (
                <div className="flex flex-col gap-1.5">
                  <textarea value={editValue} onChange={e => setEditValue(e.target.value)} autoFocus onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleEditMessage(msg.id); } if (e.key === 'Escape') { setEditingMessageId(null); setEditValue(''); } }} className="w-full resize-none rounded-lg border border-white/30 bg-white px-2 py-1.5 text-sm text-[#1B1D21] focus:outline-none" rows={2} />
                  <div className="flex items-center justify-end gap-1.5">
                    <button type="button" onClick={() => { setEditingMessageId(null); setEditValue(''); }} className="rounded-lg px-2 py-1 text-xs text-white/80 hover:bg-white/10">Cancel</button>
                    <button type="button" onClick={() => handleEditMessage(msg.id)} className="rounded-lg bg-white px-3 py-1 text-xs font-medium text-[#5B3FD4] hover:bg-white/90">Save</button>
                  </div>
                </div>
              ) : (
                <p className="whitespace-pre-wrap break-words">{msg.body}</p>
              )}
            </div>
            {/* Timestamp + read receipt */}
            {!editingMessageId && (
              <div className="mt-0.5 flex items-center gap-1 text-[10px] text-[#8A8A98]">
                {formatTime(msg.createdAt)}
                {msg.isEdited && <span className="italic">edited</span>}
                {(() => {
                  const isRead = readMessageIds.has(msg.id);
                  if (isRead) return <TbChecks className="h-3 w-3 text-[#5B3FD4]" title="Seen" />;
                  const otherMember = selectedRoom ? getOtherMember(selectedRoom) : null;
                  const isOtherOnline = otherMember ? onlineUsers.has(otherMember.userId) : false;
                  if (isOtherOnline) return <TbChecks className="h-3 w-3 text-[#8A8A98]" title="Delivered" />;
                  return <TbCheck className="h-3 w-3 text-[#8A8A98]" title="Sent" />;
                })()}
                {msg.dlpStatus === 'flagged' && <TbAlertCircle className="h-3 w-3 text-amber-500" title="Flagged by DLP" />}
              </div>
            )}
            {/* Reactions */}
            {(() => {
              const reactions = messageReactions.get(msg.id) || [];
              if (reactions.length === 0) return null;
              const grouped = new Map<string, number>();
              for (const r of reactions) grouped.set(r.emoji, (grouped.get(r.emoji) || 0) + 1);
              return (
                <div className="mt-1 flex flex-wrap gap-1">
                  {Array.from(grouped.entries()).map(([emoji, count]) => (
                    <button key={emoji} onClick={() => handleReactionToggle(msg.id, emoji)} className="flex items-center gap-1 rounded-full border border-[#EEEFF4] bg-[#E9E9EE] px-2 py-0.5 text-xs hover:border-[#5B3FD4]">
                      <span>{emoji}</span><span className="text-[#6E7079]">{count}</span>
                    </button>
                  ))}
                </div>
              );
            })()}
          </div>
        </div>,
      );
    } else {
      // ── Received — left aligned, gray bubble, avatar + sender name ──
      messageRows.push(
        <div key={msg.id} className="group relative flex items-end gap-2 px-4">
          {/* Hover actions */}
          {!editingMessageId && (
            <div className="absolute -top-3 left-12 z-10 flex items-center gap-0.5 rounded-lg border border-[#EDEBE9] bg-white py-0.5 opacity-0 shadow-md transition-opacity group-hover:opacity-100">
              <button type="button" title="Like" className="rounded-md p-1.5 text-[#6E7079] hover:bg-[#E9E9EE] hover:text-[#5B3FD4]" onClick={() => handleReactionToggle(msg.id, '👍')}>👍</button>
              <button type="button" title="Heart" className="rounded-md p-1.5 text-[#6E7079] hover:bg-[#E9E9EE] hover:text-[#5B3FD4]" onClick={() => handleReactionToggle(msg.id, '❤️')}>❤️</button>
              <button type="button" title="Reply" className="rounded-md p-1.5 text-[#6E7079] hover:bg-[#E9E9EE] hover:text-[#5B3FD4]" onClick={() => setReplyToMessage(msg)}><TbCornerUpLeft className="h-4 w-4" /></button>
              <button type="button" title="Copy" className="rounded-md p-1.5 text-[#6E7079] hover:bg-[#E9E9EE] hover:text-[#5B3FD4]" onClick={() => handleCopyMessage(msg.body)}><TbCopy className="h-4 w-4" /></button>
              <button type="button" title="Forward" className="rounded-md p-1.5 text-[#6E7079] hover:bg-[#E9E9EE] hover:text-[#5B3FD4]" onClick={() => { setForwardMessageId(msg.id); setForwardRecipients([]); setShowForwardModal(true); fetchEmployees(); }}><TbMailForward className="h-4 w-4" /></button>
            </div>
          )}
          {/* Avatar — clickable to view profile */}
          <div className="cursor-pointer" onClick={() => handleViewProfile(msg.senderId)}>
          {msg.sender.avatar ? (
            <img src={msg.sender.avatar} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover" />
          ) : (
            <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br ${pickGrad(msg.senderId)} text-xs font-bold text-white`}>
              {initialsOf(`${msg.sender.firstName} ${msg.sender.lastName}`)}
            </div>
          )}
          </div>
          {/* Gray bubble */}
          <div className="flex max-w-[75%] flex-col items-start">
            {/* Sender name */}
            <p className="mb-0.5 text-xs font-semibold text-[#5B3FD4]">{msg.sender.firstName} {msg.sender.lastName}</p>
            <div className="rounded-[10px] bg-[#E9E9EE] px-4 py-2.5 text-sm text-[#1A1A1A] shadow-sm">
              {atts.length > 0 && (
                <div className="mb-1.5 space-y-1">
                  {atts.map((a, i) => (
                    <div key={`${msg.id}-att-${i}`} className="flex items-center gap-2 rounded-lg border border-[#EEEFF4] bg-white px-2 py-1.5 text-xs text-[#1A1A1A]">
                      <TbFileText className="h-3.5 w-3.5 shrink-0 text-[#5B3FD4]" />
                      {a.dataUrl ? <a href={a.dataUrl} download={a.name} className="truncate underline text-[#5B3FD4]" title="Download">{a.name}</a> : <span className="truncate">{a.name}</span>}
                      <span className="ml-auto shrink-0 text-[#8A8A98]">{formatBytes(a.sizeBytes)}</span>
                    </div>
                  ))}
                </div>
              )}
              <p className="whitespace-pre-wrap break-words">{msg.body}</p>
            </div>
            {/* Timestamp */}
            <div className="mt-0.5 flex items-center gap-1 text-[10px] text-[#8A8A98]">
              {formatTime(msg.createdAt)}
              {msg.isEdited && <span className="italic">edited</span>}
              {msg.dlpStatus === 'flagged' && <TbAlertCircle className="h-3 w-3 text-amber-500" title="Flagged by DLP" />}
            </div>
            {/* Reactions */}
            {(() => {
              const reactions = messageReactions.get(msg.id) || [];
              if (reactions.length === 0) return null;
              const grouped = new Map<string, number>();
              for (const r of reactions) grouped.set(r.emoji, (grouped.get(r.emoji) || 0) + 1);
              return (
                <div className="mt-1 flex flex-wrap gap-1">
                  {Array.from(grouped.entries()).map(([emoji, count]) => (
                    <button key={emoji} onClick={() => handleReactionToggle(msg.id, emoji)} className="flex items-center gap-1 rounded-full border border-[#EEEFF4] bg-[#E9E9EE] px-2 py-0.5 text-xs hover:border-[#5B3FD4]">
                      <span>{emoji}</span><span className="text-[#6E7079]">{count}</span>
                    </button>
                  ))}
                </div>
              );
            })()}
          </div>
        </div>,
      );
    }
  });

  return (
    <div className="space-y-4">
      {/* ─── Breadcrumb Bar ─── */}
      <div>
        <h2 className="mb-1 text-2xl font-bold text-[#1B1D21]">Chat</h2>
        <nav aria-label="breadcrumb" className="flex items-center gap-1.5 text-sm text-[#6E7079]">
          <button onClick={() => router.push('/')} className="flex items-center gap-1 transition-colors hover:text-[#5B3FD4]" aria-label="Home">
            <TbHome className="h-4 w-4" />
          </button>
          <TbChevronRight className="h-3.5 w-3.5 text-slate-400" />
          <span>Collaboration</span>
          <TbChevronRight className="h-3.5 w-3.5 text-slate-400" />
          <span className="font-medium text-[#1B1D21]">Chat</span>
        </nav>
      </div>

      {/* ─── Chat Wrapper — single continuous panel (Teams style) ─── */}
      <div className="flex h-[calc(100vh-190px)] min-h-[560px] overflow-hidden rounded-xl border border-[#EEEFF4] bg-white shadow-sm">
        {/* ═══ LEFT: Chat list ═══ */}
        <aside className={`${selectedRoom ? 'hidden lg:flex' : 'flex'} w-full shrink-0 flex-col border-r border-[#EEEFF4] bg-[#F5F6FA] lg:w-96 lg:max-w-[24rem]`}>
          {/* Tabs row — Chats / Groups / Direct + Search toggle */}
          <div className="flex items-center gap-6 border-b border-[#EEEFF4] px-5 pt-4">
            {CHAT_FILTERS.map(f => (
              <button
                key={f.value}
                onClick={() => { setChatFilter(f.value); setShowMessageSearch(false); }}
                className={`relative pb-3 text-sm font-medium transition-colors ${
                  !showMessageSearch && chatFilter === f.value ? 'text-[#5B3FD4]' : 'text-[#6E7079] hover:text-[#1B1D21]'
                }`}
              >
                {f.label}
                {!showMessageSearch && chatFilter === f.value && <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-[#5B3FD4]" />}
              </button>
            ))}
            <button
              onClick={() => setShowMessageSearch(v => !v)}
              className={`ml-auto pb-3 text-sm font-medium transition-colors ${showMessageSearch ? 'text-[#5B3FD4]' : 'text-[#6E7079] hover:text-[#1B1D21]'}`}
              title="Search messages"
            >
              <TbSearch className="h-4 w-4" />
            </button>
          </div>

          {/* Message Search bar (toggle) */}
          {showMessageSearch && (
            <div className="px-4 py-3 border-b border-[#EEEFF4]">
              <div className="relative">
                <TbSearch className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9CA3AF]" />
                <input
                  type="text"
                  value={messageSearchQuery}
                  onChange={e => handleMessageSearch(e.target.value)}
                  placeholder="Search messages..."
                  autoFocus
                  className="w-full rounded-xl border border-[#5B3FD4]/30 bg-[#F9FAFB] py-2.5 pl-9 pr-3 text-sm text-[#1B1D21] placeholder:text-[#9CA3AF] focus:border-[#5B3FD4] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#5B3FD4]/15"
                />
              </div>
              {searchingMessages && <p className="mt-1.5 text-xs text-[#9CA3AF]">Searching...</p>}
              {!searchingMessages && messageSearchQuery && messageSearchResults.length === 0 && (
                <p className="mt-1.5 text-xs text-[#9CA3AF]">No messages found</p>
              )}
              {messageSearchResults.length > 0 && (
                <div className="mt-2 max-h-48 overflow-y-auto rounded-lg border border-[#EEEFF4]">
                  {messageSearchResults.map(r => (
                    <button
                      key={r.messageId}
                      onClick={() => {
                        const room = rooms.find(rm => rm.id === r.roomId);
                        if (room) setSelectedRoom(room);
                        setShowMessageSearch(false);
                        setMessageSearchQuery('');
                        setMessageSearchResults([]);
                      }}
                      className="flex w-full flex-col gap-0.5 px-3 py-2 text-left transition-colors hover:bg-[#F5F6FA]"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-[#5B3FD4]">{r.senderName || 'Unknown'}</span>
                        <span className="text-[10px] text-[#9CA3AF]">{formatListTime(r.createdAt)}</span>
                      </div>
                      <p className="truncate text-xs text-[#374151]">{r.body}</p>
                      <span className="text-[10px] text-[#9CA3AF]">{r.roomName || 'Direct chat'}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Search */}
          <div className="px-4 py-3">
            <div className="relative">
              <TbSearch className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9CA3AF]" />
              <input
                type="text"
                value={roomSearch}
                onChange={e => setRoomSearch(e.target.value)}
                placeholder="Search chats…"
                className="w-full rounded-xl border border-[#E9E9F0] bg-[#F9FAFB] py-2.5 pl-9 pr-3 text-sm text-[#1B1D21] placeholder:text-[#9CA3AF] focus:border-[#5B3FD4] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#5B3FD4]/15"
              />
            </div>
          </div>

          {/* Room list */}
          <div className={`flex-1 overflow-y-auto px-2 pb-2 ${SLIM_SCROLLBAR}`}>
            {loadingRooms ? (
              <div className="space-y-2 p-2">
                {[0, 1, 2, 3, 4].map(i => (
                  <div key={i} className="flex animate-pulse items-center gap-3 rounded-xl p-2">
                    <div className="h-12 w-12 shrink-0 rounded-2xl bg-slate-100" />
                    <div className="flex-1 space-y-2">
                      <div className="h-3 w-2/3 rounded bg-slate-100" />
                      <div className="h-2.5 w-4/5 rounded bg-slate-50" />
                    </div>
                  </div>
                ))}
              </div>
            ) : filteredRooms.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#6E7079]">
                <TbMessageCircle className="mx-auto mb-2 h-9 w-9 text-slate-300" />
                No chats yet. Start a new conversation!
              </div>
            ) : (() => {
              // ─── Alphabetical grouping (Jobie style) ───
              const grouped: Record<string, typeof filteredRooms> = {};
              for (const room of filteredRooms) {
                const name = getRoomName(room);
                const letter = name[0]?.toUpperCase() || '#';
                if (!grouped[letter]) grouped[letter] = [];
                grouped[letter].push(room);
              }
              const sortedLetters = Object.keys(grouped).sort();
              return sortedLetters.flatMap(letter => [
                <div key={`letter-${letter}`} className="px-4 pt-3 pb-1 text-xs font-bold text-[#8A8A98]">
                  {letter}
                </div>,
                ...grouped[letter].map(room => {
              const isSelected = selectedRoom?.id === room.id;
              const isDirect = room.roomType === 'direct';
              const isAnnouncement = room.roomType === 'announcement';
              const lastAt = room.messages?.[0]?.createdAt || room.lastMessageAt;
              return (
                <div
                  key={room.id}
                  role="button"
                  tabIndex={0}
                  aria-current={isSelected ? 'true' : undefined}
                  onClick={() => setSelectedRoom(room)}
                  onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelectedRoom(room); } }}
                  className={`group relative flex cursor-pointer items-center gap-3 rounded-xl px-3 py-3 text-left transition-colors ${isSelected ? 'bg-[#EDE9FB]' : 'hover:bg-[#F5F6FA]'}`}
                >
                  {/* Avatar */}
                  <div className="relative shrink-0">
                    {isDirect ? (
                      <>
                        <div className="cursor-pointer" onClick={(e) => { e.stopPropagation(); const other = room.members.find(m => m.userId !== myEmployeeId); if (other) handleViewProfile(other.userId); }}>
                        {(() => {
                          const other = room.members.find(m => m.userId !== myEmployeeId);
                          const avatarUrl = other?.employee?.avatar;
                          if (avatarUrl) {
                            return <img src={avatarUrl} alt={getRoomName(room)} className="h-12 w-12 rounded-2xl object-cover shadow-sm" />;
                          }
                          return (
                            <div className={`flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br ${pickGrad(room.id)} text-sm font-bold text-white shadow-sm`}>
                              {initialsOf(getRoomName(room))}
                            </div>
                          );
                        })()}
                        </div>
                        {/* Online/offline presence dot — real status from socket.io */}
                        {(() => {
                          const other = room.members.find(m => m.userId !== myEmployeeId);
                          const isOnline = other ? onlineUsers.has(other.userId) : false;
                          return (
                            <span
                              className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-white ${isOnline ? 'bg-[#22C55E]' : 'bg-[#9CA3AF]'}`}
                              title={isOnline ? 'Online' : 'Offline'}
                              aria-hidden="true"
                            />
                          );
                        })()}
                      </>
                    ) : (
                      <div className={`flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br text-white shadow-sm ${isAnnouncement ? 'from-[#F59E0B] to-[#EF4444]' : 'from-[#6366F1] to-[#5B3FD4]'}`}>
                        {getRoomIcon(room)}
                      </div>
                    )}
                  </div>
                  {/* Name + preview */}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1">
                      <p className="truncate text-sm font-semibold text-[#1B1D21]">{getRoomName(room)}</p>
                      {room.isE2EE && <TbLock className="h-3 w-3 shrink-0 text-[#5B3FD4]" title="End-to-end encrypted" />}
                    </div>
                    <p className="mt-0.5 truncate text-xs text-[#6E7079]">{room.messages?.[0]?.body || 'No messages yet'}</p>
                  </div>
                  {/* Time + unread + kebab */}
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    {lastAt && <span className="text-[10px] text-[#6E7079]">{formatListTime(lastAt)}</span>}
                    {room.unreadCount > 0 && (
                      <span className={`min-w-[20px] rounded-full px-1.5 text-center text-[10px] font-bold leading-5 text-white ${isSelected ? 'bg-[#EF4444]' : 'bg-[#6366F1]'}`}>
                        {room.unreadCount > 99 ? '99+' : room.unreadCount}
                      </span>
                    )}
                    <div className="relative">
                      <button
                        onClick={e => { e.stopPropagation(); setOpenListMenu(openListMenu === room.id ? null : room.id); setShowRoomMenu(false); }}
                        className="rounded-md p-0.5 text-slate-300 transition-colors hover:bg-slate-200/60 hover:text-slate-600"
                        title="Chat options"
                        aria-haspopup="menu"
                        aria-expanded={openListMenu === room.id}
                      >
                        <TbDotsVertical className="h-4 w-4" />
                      </button>
                      {openListMenu === room.id && (
                        <>
                          <div className="fixed inset-0 z-30" onClick={e => { e.stopPropagation(); setOpenListMenu(null); }} />
                          <div className="absolute right-0 top-6 z-40 w-44 rounded-xl border border-[#EEEFF4] bg-white py-1 shadow-lg" role="menu">
                            <button type="button" role="menuitem" className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-[#374151] hover:bg-[#F5F6FA]" onClick={e => { e.stopPropagation(); setOpenListMenu(null); }}>
                              <TbPin className="h-3.5 w-3.5 text-[#6E7079]" /> Pin Chat
                            </button>
                            <button type="button" role="menuitem" className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-[#374151] hover:bg-[#F5F6FA]" onClick={e => { e.stopPropagation(); setOpenListMenu(null); }}>
                              <TbMailForward className="h-3.5 w-3.5 text-[#6E7079]" /> Mark as Unread
                            </button>
                            <button type="button" role="menuitem" className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-[#374151] hover:bg-[#F5F6FA]" onClick={e => { e.stopPropagation(); setOpenListMenu(null); }}>
                              <TbArchive className="h-3.5 w-3.5 text-[#6E7079]" /> Archive Chat
                            </button>
                            {isGroupish(room.roomType) && (perm.canEditGroup || room.createdBy === user?.id) && (
                              <button
                                type="button"
                                role="menuitem"
                                className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-[#374151] hover:bg-[#F5F6FA]"
                                onClick={e => {
                                  e.stopPropagation();
                                  setOpenListMenu(null);
                                  setSelectedRoom(room);
                                  setRenameValue(room.name || '');
                                  setShowRenameModal(true);
                                }}
                              >
                                <TbEdit className="h-3.5 w-3.5 text-[#5B3FD4]" /> Rename Chat
                              </button>
                            )}
                            {((isDirect && perm.canDeleteDirect) || (isGroupish(room.roomType) && perm.canDeleteGroup)) && (
                              <button
                                type="button"
                                role="menuitem"
                                disabled={roomActionBusy}
                                className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-red-600 hover:bg-red-50 disabled:opacity-50"
                                onClick={e => { e.stopPropagation(); setOpenListMenu(null); handleDeleteRoom(room); }}
                              >
                                <TbTrash className="h-3.5 w-3.5" /> Delete
                              </button>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
              ])
            })()}
          </div>

          {/* New Chat button */}
          <div className="border-t border-[#EEEFF4] p-3">
            <button
              onClick={() => { setShowNewChatModal(true); fetchEmployees(); }}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#5B3FD4] py-3 text-sm font-semibold text-white shadow-sm transition-all hover:bg-[#4C35B8]"
            >
              <TbPlus className="h-4 w-4" />
              New Chat
            </button>
          </div>
        </aside>

        {/* ═══ RIGHT: Conversation card ═══ */}
        <section className={`${selectedRoom ? 'flex' : 'hidden lg:flex'} min-w-0 flex-1 flex-col bg-white`}>
          {!selectedRoom ? (
            /* Empty state */
            <div className="flex h-full flex-col items-center justify-center p-6 text-[#9CA3AF]">
              <div className="mb-4 flex h-20 w-20 items-center justify-center rounded-full bg-[#EDE9FB]">
                <TbMessageCircle className="h-10 w-10 text-[#5B3FD4]" />
              </div>
              <p className="text-sm font-semibold text-[#374151]">Select a chat to start messaging</p>
              <p className="mt-1 text-xs">Pick a conversation from the list</p>
            </div>
          ) : (
            <>
              {/* Chat header */}
              <header className="flex items-center gap-3 border-b border-[#EEEFF4] px-5 py-3">
                <button
                  onClick={() => setSelectedRoom(null)}
                  className="rounded-lg p-1.5 text-[#6E7079] transition-colors hover:bg-[#F5F6FA] lg:hidden"
                  title="Back to chats"
                  aria-label="Back to chats"
                >
                  <TbArrowLeft className="h-5 w-5" />
                </button>
                {selectedRoom.roomType === 'direct' ? (
                  <div className="relative shrink-0 cursor-pointer" onClick={() => { const other = getOtherMember(selectedRoom); if (other) handleViewProfile(other.userId); }}>
                    {(() => {
                      const other = getOtherMember(selectedRoom);
                      const avatarUrl = other?.employee?.avatar;
                      if (avatarUrl) {
                        return <img src={avatarUrl} alt={getRoomName(selectedRoom)} className="h-11 w-11 rounded-xl object-cover shadow-sm" />;
                      }
                      return (
                        <div className={`flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br ${pickGrad(selectedRoom.id)} text-xs font-bold text-white shadow-sm`}>
                          {initialsOf(getRoomName(selectedRoom))}
                        </div>
                      );
                    })()}
                    {(() => {
                      const other = getOtherMember(selectedRoom);
                      const isOnline = other ? onlineUsers.has(other.userId) : false;
                      return (
                        <span
                          className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-white ${isOnline ? 'bg-[#22C55E]' : 'bg-[#9CA3AF]'}`}
                          title={isOnline ? 'Online' : 'Offline'}
                          aria-hidden="true"
                        />
                      );
                    })()}
                  </div>
                ) : (
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#6366F1] to-[#5B3FD4] text-white shadow-sm">
                    {getRoomIcon(selectedRoom)}
                  </div>
                )}
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <h3 className="truncate font-bold text-[#1B1D21]">{getRoomName(selectedRoom)}</h3>
                    {selectedRoom.isE2EE && <TbLock className="h-3.5 w-3.5 shrink-0 text-[#5B3FD4]" title="End-to-end encrypted" />}
                  </div>
                  {selectedRoom.roomType === 'direct' ? (
                    (() => {
                      const other = getOtherMember(selectedRoom);
                      const isOnline = other ? onlineUsers.has(other.userId) : false;
                      const lastSeen = other ? (lastSeenMap.get(other.userId) || other.employee?.lastSeenAt || null) : null;
                      return (
                        <p className={`flex items-center gap-1.5 text-xs ${isOnline ? 'text-[#22C55E]' : 'text-[#9CA3AF]'}`}>
                          <span className={`h-1.5 w-1.5 rounded-full ${isOnline ? 'bg-[#22C55E]' : 'bg-[#9CA3AF]'}`} aria-hidden="true" />
                          {isOnline ? 'Online' : formatLastSeen(lastSeen)}
                        </p>
                      );
                    })()
                  ) : (
                    (perm.canEditGroup || selectedRoom?.createdBy === user?.id) ? (
                      <button
                        onClick={() => { setAddMemberIds([]); setShowAddMembersModal(true); fetchEmployees(); }}
                        className="text-left text-xs text-[#6E7079] transition-colors hover:text-[#5B3FD4]"
                        title="Add members"
                      >
                        {selectedRoom.members.length} member{selectedRoom.members.length !== 1 ? 's' : ''}
                        {selectedRoom.roomType === 'project' ? ' · Project workspace' : ''}
                        {selectedRoom.isAnnouncement ? ' · Announcement' : ''} · Add members
                      </button>
                    ) : (
                      <p className="text-xs text-[#6E7079]">
                        {selectedRoom.members.length} member{selectedRoom.members.length !== 1 ? 's' : ''}
                        {selectedRoom.roomType === 'project' ? ' · Project workspace' : ''}
                        {selectedRoom.isAnnouncement ? ' · Announcement' : ''}
                      </p>
                    )
                  )}
                </div>
                <div className="ml-auto flex items-center gap-2">
                  {/* Single call button with dropdown for Audio / Video / Google Meet */}
                  {selectedRoom.roomType === 'direct' && (
                    <div className="relative">
                      <button
                        type="button"
                        onClick={() => setShowCallMenu(v => !v)}
                        className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#5B3FD4] text-white shadow-sm transition-all hover:bg-[#4C35B8]"
                        title="Start a call"
                      >
                        <TbVideo className="h-5 w-5" />
                      </button>
                      {showCallMenu && (
                        <>
                          <div className="fixed inset-0 z-30" onClick={() => setShowCallMenu(false)} />
                          <div className="absolute right-0 top-11 z-40 w-56 rounded-xl border border-[#EEEFF4] bg-white py-1 shadow-lg" role="menu">
                            {/* Audio Call (WebRTC) */}
                            <button
                              type="button"
                              role="menuitem"
                              className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm text-[#1B1D21] hover:bg-[#F5F6FA]"
                              onClick={() => {
                                setShowCallMenu(false);
                                const other = getOtherMember(selectedRoom);
                                if (other) {
                                  const myName = user?.name || (user?.employee ? `${user.employee.firstName} ${user.employee.lastName}` : 'Caller');
                                  const myAvatar = user?.avatar || user?.employee?.avatar || null;
                                  const calleeName = other.employee ? `${other.employee.firstName} ${other.employee.lastName}` : 'Unknown';
                                  const calleeAvatar = other.employee?.avatar || null;
                                  call.initiateCall(other.userId, 'audio', myName, myAvatar, calleeName, calleeAvatar);
                                }
                              }}
                            >
                              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#22C55E] text-white"><TbPhone className="h-4 w-4" /></span>
                              Audio Call
                            </button>
                            {/* Video Call (WebRTC) */}
                            <button
                              type="button"
                              role="menuitem"
                              className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm text-[#1B1D21] hover:bg-[#F5F6FA]"
                              onClick={() => {
                                setShowCallMenu(false);
                                const other = getOtherMember(selectedRoom);
                                if (other) {
                                  const myName = user?.name || (user?.employee ? `${user.employee.firstName} ${user.employee.lastName}` : 'Caller');
                                  const myAvatar = user?.avatar || user?.employee?.avatar || null;
                                  const calleeName = other.employee ? `${other.employee.firstName} ${other.employee.lastName}` : 'Unknown';
                                  const calleeAvatar = other.employee?.avatar || null;
                                  call.initiateCall(other.userId, 'video', myName, myAvatar, calleeName, calleeAvatar);
                                }
                              }}
                            >
                              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#5B3FD4] text-white"><TbVideo className="h-4 w-4" /></span>
                              Video Call
                            </button>
                            {/* Google Meet */}
                            <button
                              type="button"
                              role="menuitem"
                              className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm text-[#1B1D21] hover:bg-[#F5F6FA]"
                              onClick={async () => {
                                setShowCallMenu(false);
                                if (!selectedRoom) return;
                                const loadingToast = toast.loading('Creating Google Meet...');
                                try {
                                  const r = await fetch('/api/collaboration/chat/google-meet/create', {
                                    method: 'POST',
                                    headers: getAuthHeaders(),
                                    body: JSON.stringify({ roomId: selectedRoom.id }),
                                  });
                                  const d = await r.json();
                                  if (!r.ok) {
                                    if (d.code === 'NOT_CONNECTED' || d.code === 'RECONNECT_NEEDED') {
                                      toast.error(d.code === 'NOT_CONNECTED' ? 'Company Google account not connected. An admin must connect it first.' : 'Google authorization expired. An admin must reconnect.', { id: loadingToast });
                                      // If admin, open the connect flow
                                      const adminRoles = ['super_admin', 'tenant_admin', 'ceo', 'admin', 'hr_admin', 'company_hr_admin'];
                                      if (adminRoles.includes(user?.role || '')) {
                                        const connectRes = await fetch('/api/collaboration/chat/google-meet/connect', { headers: getAuthHeaders() });
                                        const connectData = await connectRes.json();
                                        if (connectData.authUrl) window.open(connectData.authUrl, '_blank');
                                      }
                                    } else {
                                      throw new Error(d.error || 'Failed');
                                    }
                                  } else {
                                    toast.success('Google Meet link sent in chat! Click the link to join.', { id: loadingToast });
                                    fetchMessages(selectedRoom.id);
                                    fetchRooms();
                                  }
                                } catch (e) {
                                  toast.error(e instanceof Error ? e.message : 'Failed to create Google Meet', { id: loadingToast });
                                }
                              }}
                            >
                              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#4285F4] text-white">
                                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor"><path d="M17 10.5V7c0-.55-.45-1-1-1H4c-.55 0-1 .45-1 1v10c0 .55.45 1 1 1h12c.55 0 1-.45 1-1v-3.5l4 4v-11l-4 4z"/></svg>
                              </span>
                              Google Meet
                              <span className="ml-auto text-[10px] text-[#9A9AB0]">Opens Meet</span>
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  )}
                  {isGroupish(selectedRoom.roomType) && (perm.canEditGroup || selectedRoom.createdBy === user?.id) && (
                    <button
                      type="button"
                      onClick={() => { setAddMemberIds([]); setShowAddMembersModal(true); fetchEmployees(); }}
                      className="rounded-lg p-2 text-[#6E7079] transition-colors hover:bg-[#F5F6FA] hover:text-[#5B3FD4]"
                      title="Add members"
                    >
                      <TbUserPlus className="h-5 w-5" />
                    </button>
                  )}
                  <button type="button" className="rounded-lg p-2 text-[#6E7079] transition-colors hover:bg-[#F5F6FA] hover:text-[#5B3FD4]" title="Search in conversation">
                    <TbSearch className="h-4 w-4" />
                  </button>
                  <div className="relative">
                    <button
                      onClick={() => { setShowRoomMenu(v => !v); setOpenListMenu(null); }}
                      className="rounded-lg p-2 text-[#6E7079] transition-colors hover:bg-[#F5F6FA] hover:text-[#5B3FD4]"
                      title="Chat actions"
                      aria-haspopup="menu"
                      aria-expanded={showRoomMenu}
                    >
                      <TbDotsVertical className="h-4 w-4" />
                    </button>
                    {showRoomMenu && (
                      <>
                        <div className="fixed inset-0 z-30" onClick={() => setShowRoomMenu(false)} />
                        <div className="absolute right-0 top-10 z-40 w-56 rounded-xl border border-[#EEEFF4] bg-white py-1 shadow-lg" role="menu">
                          <button type="button" role="menuitem" className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-[#374151] hover:bg-[#F5F6FA]" onClick={() => setShowRoomMenu(false)}>
                            <TbVolumeOff className="h-3.5 w-3.5 text-[#6E7079]" /> Mute Notification
                          </button>
                          <button type="button" role="menuitem" className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-[#374151] hover:bg-[#F5F6FA]" onClick={() => {
                            const other = getOtherMember(selectedRoom);
                            if (other) handleViewProfile(other.userId);
                          }}>
                            <TbUser className="h-3.5 w-3.5 text-[#6E7079]" /> View Profile
                          </button>
                          {isGroupish(selectedRoom.roomType) && (perm.canEditGroup || selectedRoom.createdBy === user?.id) && (
                            <button
                              type="button"
                              role="menuitem"
                              className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-[#374151] hover:bg-[#F5F6FA]"
                              onClick={() => { setShowRoomMenu(false); setAddMemberIds([]); setShowAddMembersModal(true); fetchEmployees(); }}
                            >
                              <TbUserPlus className="h-3.5 w-3.5 text-[#5B3FD4]" /> Add Members
                            </button>
                          )}
                          {isGroupish(selectedRoom.roomType) && (perm.canEditGroup || selectedRoom.createdBy === user?.id) && (
                            <button type="button" role="menuitem" className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-[#374151] hover:bg-[#F5F6FA]" onClick={openRename}>
                              <TbEdit className="h-3.5 w-3.5 text-[#5B3FD4]" /> Rename Chat
                            </button>
                          )}
                          <button type="button" role="menuitem" className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-[#374151] hover:bg-[#F5F6FA]" onClick={() => setShowRoomMenu(false)}>
                            <TbEraser className="h-3.5 w-3.5 text-[#6E7079]" /> Clear Messages
                          </button>
                          {/* AI Agent toggle — only for group chats */}
                          {isGroupish(selectedRoom.roomType) && (
                            <button
                              type="button"
                              role="menuitem"
                              className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-[#374151] hover:bg-[#F5F6FA]"
                              onClick={() => { setShowRoomMenu(false); handleToggleAIAgent(); }}
                            >
                              <TbRobot className="h-3.5 w-3.5 text-[#5B3FD4]" />
                              {selectedRoom.aiAgentEnabled ? 'Disable AI Agent' : 'Enable AI Agent'}
                            </button>
                          )}
                          {/* Block / Unblock — only for direct chats */}
                          {selectedRoom.roomType === 'direct' && (() => {
                            const other = getOtherMember(selectedRoom);
                            if (!other) return null;
                            const isBlocked = blockedUserIds.has(other.userId);
                            return (
                              <button
                                type="button"
                                role="menuitem"
                                className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-red-600 hover:bg-red-50"
                                onClick={() => { setShowRoomMenu(false); isBlocked ? handleUnblockUser(other.userId) : handleBlockUser(other.userId); }}
                              >
                                <TbBan className="h-3.5 w-3.5" />
                                {isBlocked ? 'Unblock' : 'Block'} User
                              </button>
                            );
                          })()}
                          {((selectedRoom.roomType === 'direct' && perm.canDeleteDirect) ||
                            (isGroupish(selectedRoom.roomType) && perm.canDeleteGroup)) && (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => handleDeleteRoom()}
                              disabled={roomActionBusy}
                              className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-red-600 hover:bg-red-50 disabled:opacity-50"
                            >
                              <TbTrash className="h-3.5 w-3.5" />
                              {selectedRoom.roomType === 'direct' ? 'Delete direct chat' : 'Delete for everyone'}
                            </button>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </header>

              {/* Messages */}
              <div className={`flex-1 space-y-4 overflow-y-auto bg-white px-5 py-4 ${SLIM_SCROLLBAR}`}>
                {loadingMessages ? (
                  <div className="flex h-full items-center justify-center">
                    <TbRefresh className="h-5 w-5 animate-spin text-[#5B3FD4]" />
                  </div>
                ) : messages.length === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center text-[#9CA3AF]">
                    <div className="mb-3 flex h-16 w-16 items-center justify-center rounded-full bg-[#EDE9FB]">
                      <TbMessageCircle className="h-8 w-8 text-[#5B3FD4]" />
                    </div>
                    <p className="text-sm font-medium text-[#374151]">No messages yet. Say hello!</p>
                  </div>
                ) : (
                  messageRows
                )}
                {/* Typing indicator */}
                {typingUsers.size > 0 && (
                  <div className="flex items-center gap-2 px-2 py-1 text-xs text-[#6E7079]">
                    <div className="flex gap-0.5">
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[#5B3FD4]" style={{ animationDelay: '0ms' }} />
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[#5B3FD4]" style={{ animationDelay: '150ms' }} />
                      <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[#5B3FD4]" style={{ animationDelay: '300ms' }} />
                    </div>
                    <span>{Array.from(typingUsers.values()).join(', ')} {typingUsers.size === 1 ? 'is' : 'are'} typing...</span>
                  </div>
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Composer — Jobie style: gray pill with Send button inside */}
              <footer className="px-4 pb-4 pt-2">
                {/* Reply preview */}
                {replyToMessage && (
                  <div className="mb-2 flex items-center gap-2 rounded-lg border border-[#5B3FD4]/30 bg-[#EDE9FB] px-3 py-2">
                    <TbCornerUpLeft className="h-4 w-4 shrink-0 text-[#5B3FD4]" />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-[#5B3FD4]">Replying to {replyToMessage.sender.firstName} {replyToMessage.sender.lastName}</p>
                      <p className="truncate text-xs text-[#6E7079]">{replyToMessage.body}</p>
                    </div>
                    <button onClick={() => setReplyToMessage(null)} className="text-[#6E7079] hover:text-red-500" title="Cancel reply">
                      <TbX className="h-4 w-4" />
                    </button>
                  </div>
                )}
                {pendingAttachments.length > 0 && (
                  <div className="mb-2 flex flex-wrap gap-1.5">
                    {pendingAttachments.map((a, i) => (
                      <span key={`pending-${i}`} className="inline-flex max-w-[240px] items-center gap-1.5 rounded-lg border border-[#5B3FD4]/20 bg-[#EDE9FB] px-2 py-1 text-xs text-[#5B3FD4]">
                        <TbFileText className="h-3 w-3 shrink-0" />
                        <span className="truncate">{a.name}</span>
                        <span className="shrink-0 text-[#9CA3AF]">{formatBytes(a.sizeBytes)}</span>
                        <button onClick={() => setPendingAttachments(prev => prev.filter((_, j) => j !== i))} className="text-[#9CA3AF] hover:text-red-500" title="Remove">
                          <TbX className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                <input ref={fileInputRef} type="file" multiple className="hidden" onChange={e => handleFilesPicked(e.target.files)} />
                {/* Gray pill composer with Send button inside */}
                <div className="flex items-center gap-2 rounded-[12px] bg-[#E9E9EE] p-1.5">
                  {/* Attach button */}
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={sendingMessage}
                    className="shrink-0 rounded-lg p-2.5 text-[#6E7079] transition-colors hover:bg-white hover:text-[#5B3FD4] disabled:opacity-50"
                    title="Attach files (max 5 × 4 MB)"
                    aria-label="Attach files"
                  >
                    <TbPaperclip className="h-5 w-5" />
                  </button>
                  {/* Emoji button */}
                  <div className="relative shrink-0">
                    <button
                      type="button"
                      onClick={() => setShowEmoji(v => !v)}
                      className={`rounded-lg p-2.5 transition-colors hover:bg-white ${showEmoji ? 'text-[#5B3FD4]' : 'text-[#6E7079] hover:text-[#5B3FD4]'}`}
                      title="Emoji"
                      aria-label="Insert emoji"
                      aria-expanded={showEmoji}
                    >
                      <TbMoodSmile className="h-5 w-5" />
                    </button>
                    {showEmoji && (
                      <>
                        <div className="fixed inset-0 z-30" onClick={() => setShowEmoji(false)} />
                        <div className="absolute bottom-full left-0 z-40 mb-2 w-64 rounded-lg border border-[#EEEFF4] bg-white p-2 shadow-lg">
                          <div className="grid grid-cols-8 gap-1">
                            {EMOJI_PICKS.map(em => (
                              <button key={em} type="button" onClick={() => { setNewMessage(prev => prev + em); setShowEmoji(false); }} className="rounded-lg p-1 text-lg transition-colors hover:bg-[#E9E9EE]" title={`Insert ${em}`}>
                                {em}
                              </button>
                            ))}
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                  {/* Text input — textarea for Shift+Enter new line support */}
                  <textarea
                    value={newMessage}
                    onChange={e => {
                      setNewMessage(e.target.value);
                      if (selectedRoom && realtime.isConnected) {
                        realtime.sendTypingStart(selectedRoom.id);
                        if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
                        typingTimeoutRef.current = setTimeout(() => { realtime.sendTypingStop(selectedRoom.id); }, 2000);
                      }
                    }}
                    onKeyDown={e => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        if (selectedRoom && realtime.isConnected) { realtime.sendTypingStop(selectedRoom.id); if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current); }
                        handleSendMessage();
                      }
                      // Shift+Enter: allow default behavior (new line in textarea)
                    }}
                    placeholder="Type a message..."
                    rows={1}
                    className="min-w-0 max-h-24 flex-1 resize-none border-0 bg-transparent px-2 py-2 text-sm text-[#1B1D21] placeholder:text-[#8A8A98] focus:outline-none"
                    aria-label="Message"
                  />
                  {/* Send button — Jobie purple with text + icon */}
                  <button
                    type="button"
                    onClick={handleSendMessage}
                    disabled={sendingMessage || (!newMessage.trim() && pendingAttachments.length === 0)}
                    className="flex shrink-0 items-center gap-1.5 rounded-[10px] bg-[#5B3FD4] px-4 py-2.5 text-sm font-semibold text-white transition-all hover:bg-[#4C35B8] disabled:cursor-not-allowed disabled:opacity-40"
                    title="Send"
                    aria-label="Send message"
                  >
                    {sendingMessage ? <TbRefresh className="h-4 w-4 animate-spin" /> : <TbSend className="h-4 w-4" />}
                    <span className="hidden sm:inline">Send</span>
                  </button>
                </div>
              </footer>
            </>
          )}
        </section>

        {/* ═══ RIGHT: Media & Files panel (Jobie style) ═══ */}
        <aside className={`${selectedRoom ? 'hidden lg:flex' : 'flex'} w-72 shrink-0 flex-col border-l border-[#EEEFF4] bg-white`}>
          {/* Tabs: Media / Files / Members */}
          <div className="flex items-center gap-1 border-b border-[#EEEFF4] px-4 py-3">
            {(['Media', 'Files', 'Members'] as const).map(tab => (
              <button
                key={tab}
                onClick={() => setRightPanelTab(tab)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  rightPanelTab === tab ? 'bg-[#5B3FD4] text-white' : 'text-[#6E7079] hover:bg-[#E9E9EE]'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          {/* Content */}
          <div className="flex-1 overflow-y-auto p-4">
            {rightPanelTab === 'Media' && (
              <div>
                <h4 className="mb-3 text-sm font-bold text-[#1A1A1A]">Media</h4>
                {(() => {
                  const mediaAtts = messages.flatMap(m => {
                    const atts = parseAttachments(m.attachments);
                    return atts.filter(a => a.dataUrl && a.mimeType?.startsWith('image/'));
                  });
                  if (mediaAtts.length === 0) {
                    return <p className="text-xs text-[#8A8A98]">No media shared yet.</p>;
                  }
                  return (
                    <div className="grid grid-cols-3 gap-2">
                      {mediaAtts.slice(0, 15).map((a, i) => (
                        <a key={i} href={a.dataUrl} download={a.name} className="block">
                          <img src={a.dataUrl} alt={a.name} className="h-16 w-16 rounded-lg object-cover" />
                        </a>
                      ))}
                    </div>
                  );
                })()}
              </div>
            )}

            {rightPanelTab === 'Files' && (
              <div>
                <h4 className="mb-3 text-sm font-bold text-[#1A1A1A]">Files</h4>
                {(() => {
                  const fileAtts = messages.flatMap(m => {
                    const atts = parseAttachments(m.attachments);
                    return atts.filter(a => !a.mimeType?.startsWith('image/'));
                  });
                  if (fileAtts.length === 0) {
                    return <p className="text-xs text-[#8A8A98]">No files shared yet.</p>;
                  }
                  return (
                    <div className="space-y-2">
                      {fileAtts.slice(0, 20).map((a, i) => (
                        <div key={i} className="flex items-center gap-2">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#EDE9FB]">
                            <TbFileText className="h-4 w-4 text-[#5B3FD4]" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-medium text-[#1A1A1A]">{a.name}</p>
                            <p className="text-[10px] text-[#8A8A98]">{formatBytes(a.sizeBytes)}</p>
                          </div>
                          {a.dataUrl && (
                            <a href={a.dataUrl} download={a.name} className="text-[#5B3FD4] hover:underline">
                              <TbChevronRight className="h-4 w-4" />
                            </a>
                          )}
                        </div>
                      ))}
                    </div>
                  );
                })()}
              </div>
            )}

            {rightPanelTab === 'Members' && (
              <div>
                <h4 className="mb-3 text-sm font-bold text-[#1A1A1A]">Members ({selectedRoom?.members.length || 0})</h4>
                <div className="space-y-2">
                  {selectedRoom?.members.map(m => {
                    const isOnline = onlineUsers.has(m.userId);
                    const isMe = m.userId === myEmployeeId;
                    return (
                      <div key={m.userId} className="flex cursor-pointer items-center gap-2 rounded-lg p-1 hover:bg-[#F5F6FA]" onClick={() => handleViewProfile(m.userId)}>
                        <div className="relative shrink-0">
                          {m.employee?.avatar ? (
                            <img src={m.employee.avatar} alt="" className="h-8 w-8 rounded-full object-cover" />
                          ) : (
                            <div className={`flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br ${pickGrad(m.userId)} text-[10px] font-bold text-white`}>
                              {initialsOf(m.employee ? `${m.employee.firstName} ${m.employee.lastName}` : '?')}
                            </div>
                          )}
                          <span className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border border-white ${isOnline ? 'bg-[#1FC16B]' : 'bg-[#9CA3AF]'}`} />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-medium text-[#1A1A1A]">
                            {m.employee ? `${m.employee.firstName} ${m.employee.lastName}` : 'Unknown'}
                            {isMe && <span className="ml-1 text-[10px] text-[#5B3FD4]">(You)</span>}
                          </p>
                          <p className="text-[10px] text-[#8A8A98]">{isOnline ? 'Online' : formatLastSeen(lastSeenMap.get(m.userId) || m.employee?.lastSeenAt)}</p>
                        </div>
                        {m.role === 'admin' && <span className="text-[10px] font-medium text-[#5B3FD4]">Admin</span>}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* ─── New Chat Modal ─── */}
      {showNewChatModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-lg font-semibold text-[#1B1D21]">New Conversation</h3>
              <button onClick={() => setShowNewChatModal(false)} className="text-[#6E7079] hover:text-[#1B1D21]" aria-label="Close">
                <TbX className="h-5 w-5" />
              </button>
            </div>

            {/* Chat Type */}
            <div className="mb-4 flex gap-2">
              <button
                onClick={() => setNewChatType('direct')}
                className={`flex-1 rounded-lg py-2 text-sm font-medium transition-colors ${
                  newChatType === 'direct'
                    ? 'bg-[#5B3FD4] text-white shadow-sm'
                    : 'bg-[#F5F6FA] text-[#6E7079] hover:bg-[#EDE9FB]'
                }`}
              >
                <TbMessageCircle className="mr-1 inline h-4 w-4" /> Direct
              </button>
              {perm.canCreateGroup && (
                <button
                  onClick={() => setNewChatType('group')}
                  className={`flex-1 rounded-lg py-2 text-sm font-medium transition-colors ${
                    newChatType === 'group'
                      ? 'bg-[#5B3FD4] text-white shadow-sm'
                      : 'bg-[#F5F6FA] text-[#6E7079] hover:bg-[#EDE9FB]'
                  }`}
                >
                  <TbUsers className="mr-1 inline h-4 w-4" /> Group
                </button>
              )}
            </div>

            {newChatType === 'group' && (
              <input
                type="text"
                value={newChatName}
                onChange={e => setNewChatName(e.target.value)}
                placeholder="Group name..."
                className="mb-4 w-full rounded-lg border border-[#E9E9F0] px-3 py-2 text-sm focus:border-[#5B3FD4] focus:outline-none focus:ring-2 focus:ring-[#5B3FD4]/15"
              />
            )}

            {/* Employee Search */}
            <div className="relative mb-3">
              <TbSearch className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9CA3AF]" />
              <input
                type="text"
                value={employeeSearch}
                onChange={e => { setEmployeeSearch(e.target.value); if (e.target.value.length >= 1) fetchEmployees(e.target.value); }}
                placeholder="Search employees..."
                className="w-full rounded-lg border border-[#E9E9F0] py-2 pl-9 pr-3 text-sm focus:border-[#5B3FD4] focus:outline-none focus:ring-2 focus:ring-[#5B3FD4]/15"
              />
            </div>

            {/* Selected Members */}
            {newChatMembers.length > 0 && (
              <div className="mb-3 flex flex-wrap gap-1.5">
                {newChatMembers.map(id => {
                  const emp = employees.find(e => e.id === id);
                  return emp ? (
                    <span key={id} className="flex items-center gap-1 rounded-lg bg-[#EDE9FB] px-2 py-1 text-xs text-[#5B3FD4]">
                      {emp.firstName} {emp.lastName}
                      <button onClick={() => setNewChatMembers(prev => prev.filter(m => m !== id))} className="hover:text-red-500" title="Remove">
                        <TbX className="h-3 w-3" />
                      </button>
                    </span>
                  ) : null;
                })}
              </div>
            )}

            {/* Employee List */}
            <div className="max-h-48 overflow-y-auto rounded-lg border border-[#EEEFF4]">
              {loadingEmployees ? (
                <div className="p-4 text-center text-xs text-[#9CA3AF]">Loading...</div>
              ) : employees.filter(e => e.id !== user?.id).map(emp => (
                <button
                  key={emp.id}
                  onClick={() => {
                    if (newChatType === 'direct') {
                      setNewChatMembers([emp.id]);
                    } else {
                      setNewChatMembers(prev => prev.includes(emp.id) ? prev.filter(m => m !== emp.id) : [...prev, emp.id]);
                    }
                  }}
                  className={`flex w-full items-center gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-[#F5F6FA] ${
                    newChatMembers.includes(emp.id) ? 'bg-[#EDE9FB]' : ''
                  }`}
                >
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#6366F1] to-[#5B3FD4] text-[10px] font-bold text-white">
                    {emp.firstName[0]}{emp.lastName[0]}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate font-medium text-[#1B1D21]">{emp.firstName} {emp.lastName}</p>
                    <p className="text-[10px] text-[#9CA3AF]">{emp.department?.name || 'No Dept'}</p>
                  </div>
                  {newChatMembers.includes(emp.id) && <TbCheck className="ml-auto h-3.5 w-3.5 shrink-0 text-[#5B3FD4]" />}
                </button>
              ))}
            </div>

            <button
              onClick={handleCreateRoom}
              disabled={newChatMembers.length === 0}
              className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-[#5B3FD4] py-2.5 text-sm font-semibold text-white shadow-sm transition-all hover:bg-[#4C35B8] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <TbPlus className="h-4 w-4" />
              Create {newChatType === 'direct' ? 'Direct' : 'Group'} Chat
            </button>
          </div>
        </div>
      )}

      {/* ─── Add Members Modal (Task 120) ─── */}
      {showAddMembersModal && selectedRoom && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
            <div className="mb-1 flex items-center justify-between">
              <h3 className="text-lg font-semibold text-[#1B1D21]">Add Members</h3>
              <button onClick={() => setShowAddMembersModal(false)} className="text-[#6E7079] hover:text-[#1B1D21]" aria-label="Close">
                <TbX className="h-5 w-5" />
              </button>
            </div>
            <p className="mb-4 text-xs text-[#9CA3AF]">To "{getRoomName(selectedRoom)}" · {selectedRoom.members.length} already in</p>

            <div className="relative mb-3">
              <TbSearch className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9CA3AF]" />
              <input
                type="text"
                value={employeeSearch}
                onChange={e => { setEmployeeSearch(e.target.value); if (e.target.value.length >= 1) fetchEmployees(e.target.value); }}
                placeholder="Search employees..."
                className="w-full rounded-lg border border-[#E9E9F0] py-2 pl-9 pr-3 text-sm focus:border-[#5B3FD4] focus:outline-none focus:ring-2 focus:ring-[#5B3FD4]/15"
              />
            </div>

            {addMemberIds.length > 0 && (
              <div className="mb-3 flex flex-wrap gap-1.5">
                {addMemberIds.map(id => {
                  const emp = employees.find(e => e.id === id);
                  return emp ? (
                    <span key={id} className="flex items-center gap-1 rounded-lg bg-[#EDE9FB] px-2 py-1 text-xs text-[#5B3FD4]">
                      {emp.firstName} {emp.lastName}
                      <button onClick={() => setAddMemberIds(prev => prev.filter(m => m !== id))} className="hover:text-red-500" title="Remove">
                        <TbX className="h-3 w-3" />
                      </button>
                    </span>
                  ) : null;
                })}
              </div>
            )}

            <div className="max-h-48 overflow-y-auto rounded-lg border border-[#EEEFF4]">
              {loadingEmployees ? (
                <div className="p-4 text-center text-xs text-[#9CA3AF]">Loading...</div>
              ) : employees.filter(e => e.id !== user?.id && !selectedRoom.members.some(m => m.userId === e.id)).length === 0 ? (
                <div className="p-4 text-center text-xs text-[#9CA3AF]">Everyone here is already in this chat</div>
              ) : employees.filter(e => e.id !== user?.id && !selectedRoom.members.some(m => m.userId === e.id)).map(emp => (
                <button
                  key={emp.id}
                  onClick={() => setAddMemberIds(prev => prev.includes(emp.id) ? prev.filter(m => m !== emp.id) : [...prev, emp.id])}
                  className={`flex w-full items-center gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-[#F5F6FA] ${
                    addMemberIds.includes(emp.id) ? 'bg-[#EDE9FB]' : ''
                  }`}
                >
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#6366F1] to-[#5B3FD4] text-[10px] font-bold text-white">
                    {emp.firstName[0]}{emp.lastName[0]}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate font-medium text-[#1B1D21]">{emp.firstName} {emp.lastName}</p>
                    <p className="text-[10px] text-[#9CA3AF]">{emp.department?.name || 'No Dept'}</p>
                  </div>
                  {addMemberIds.includes(emp.id) && <TbCheck className="ml-auto h-3.5 w-3.5 shrink-0 text-[#5B3FD4]" />}
                </button>
              ))}
            </div>

            <button
              onClick={handleAddMembers}
              disabled={addingMembers || addMemberIds.length === 0}
              className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-[#5B3FD4] py-2.5 text-sm font-semibold text-white shadow-sm transition-all hover:bg-[#4C35B8] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <TbUserPlus className="h-4 w-4" />
              {addingMembers ? 'Adding…' : `Add ${addMemberIds.length || ''} to Chat`}
            </button>
          </div>
        </div>
      )}

      {/* ─── Rename Chat Modal (Task 122) ─── */}
      {showRenameModal && selectedRoom && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-lg font-semibold text-[#1B1D21]">Rename Chat</h3>
              <button onClick={() => setShowRenameModal(false)} className="text-[#6E7079] hover:text-[#1B1D21]" aria-label="Close">
                <TbX className="h-5 w-5" />
              </button>
            </div>
            <input
              type="text"
              value={renameValue}
              onChange={e => setRenameValue(e.target.value)}
              placeholder="New chat name..."
              autoFocus
              onKeyDown={e => { if (e.key === 'Enter') handleRenameRoom(); }}
              className="mb-4 w-full rounded-lg border border-[#E9E9F0] px-3 py-2 text-sm focus:border-[#5B3FD4] focus:outline-none focus:ring-2 focus:ring-[#5B3FD4]/15"
            />
            <button
              onClick={handleRenameRoom}
              disabled={roomActionBusy || !renameValue.trim()}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#5B3FD4] py-2.5 text-sm font-semibold text-white shadow-sm transition-all hover:bg-[#4C35B8] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <TbCheck className="h-4 w-4" />
              {roomActionBusy ? 'Saving…' : 'Save Name'}
            </button>
          </div>
        </div>
      )}

      {/* ─── Forward Message Modal ─── */}
      {showForwardModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-lg font-semibold text-[#1B1D21]">Forward Message</h3>
              <button onClick={() => { setShowForwardModal(false); setForwardRecipients([]); }} className="text-[#6E7079] hover:text-[#1B1D21]" aria-label="Close">
                <TbX className="h-5 w-5" />
              </button>
            </div>
            <p className="mb-4 text-xs text-[#9CA3AF]">Select one or more recipients to forward this message to.</p>

            {/* Employee Search */}
            <div className="relative mb-3">
              <TbSearch className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9CA3AF]" />
              <input
                type="text"
                value={employeeSearch}
                onChange={e => { setEmployeeSearch(e.target.value); if (e.target.value.length >= 1) fetchEmployees(e.target.value); }}
                placeholder="Search employees by name, email, ID..."
                className="w-full rounded-lg border border-[#E9E9F0] py-2 pl-9 pr-3 text-sm focus:border-[#5B3FD4] focus:outline-none focus:ring-2 focus:ring-[#5B3FD4]/15"
              />
            </div>

            {/* Selected Recipients */}
            {forwardRecipients.length > 0 && (
              <div className="mb-3 flex flex-wrap gap-1.5">
                {forwardRecipients.map(id => {
                  const emp = employees.find(e => e.id === id);
                  return emp ? (
                    <span key={id} className="flex items-center gap-1 rounded-lg bg-[#EDE9FB] px-2 py-1 text-xs text-[#5B3FD4]">
                      {emp.firstName} {emp.lastName}
                      <button onClick={() => setForwardRecipients(prev => prev.filter(r => r !== id))} className="hover:text-red-500" title="Remove">
                        <TbX className="h-3 w-3" />
                      </button>
                    </span>
                  ) : null;
                })}
              </div>
            )}

            {/* Employee List */}
            <div className="max-h-48 overflow-y-auto rounded-lg border border-[#EEEFF4]">
              {loadingEmployees ? (
                <div className="p-4 text-center text-xs text-[#9CA3AF]">Loading...</div>
              ) : employees.filter(e => e.id !== user?.id).length === 0 ? (
                <div className="p-4 text-center text-xs text-[#9CA3AF]">No employees found</div>
              ) : employees.filter(e => e.id !== user?.id).map(emp => (
                <button
                  key={emp.id}
                  onClick={() => setForwardRecipients(prev => prev.includes(emp.id) ? prev.filter(r => r !== emp.id) : [...prev, emp.id])}
                  className={`flex w-full items-center gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-[#F5F6FA] ${
                    forwardRecipients.includes(emp.id) ? 'bg-[#EDE9FB]' : ''
                  }`}
                >
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#6366F1] to-[#5B3FD4] text-[10px] font-bold text-white">
                    {emp.firstName[0]}{emp.lastName[0]}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate font-medium text-[#1B1D21]">{emp.firstName} {emp.lastName}</p>
                    <p className="text-[10px] text-[#9CA3AF]">{emp.department?.name || 'No Dept'}</p>
                  </div>
                  {forwardRecipients.includes(emp.id) && <TbCheck className="ml-auto h-3.5 w-3.5 shrink-0 text-[#5B3FD4]" />}
                </button>
              ))}
            </div>

            <button
              onClick={handleForwardMessage}
              disabled={forwarding || forwardRecipients.length === 0}
              className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-[#5B3FD4] py-2.5 text-sm font-semibold text-white shadow-sm transition-all hover:bg-[#4C35B8] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <TbMailForward className="h-4 w-4" />
              {forwarding ? 'Forwarding…' : `Forward to ${forwardRecipients.length || ''} recipient(s)`}
            </button>
          </div>
        </div>
      )}
      {/* ─── Call Modal (WebRTC audio/video) ─── */}
      <CallModal
        callState={call.callState}
        localStream={call.localStream}
        remoteStream={call.remoteStream}
        onEnd={call.endCall}
        onToggleMute={call.toggleMute}
        onToggleVideo={call.toggleVideo}
        onAccept={call.acceptCall}
        onReject={call.rejectCall}
      />

      {/* ─── View Profile Modal ─── */}
      {showProfileModal && profileEmployee && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-lg font-semibold text-[#1B1D21]">Employee Profile</h3>
              <button onClick={() => setShowProfileModal(false)} className="text-[#6E7079] hover:text-[#1B1D21]" aria-label="Close">
                <TbX className="h-5 w-5" />
              </button>
            </div>
            {/* Avatar — square box with + upload button for own profile */}
            <div className="mb-4 flex justify-center">
              <div className="relative">
                {profileEmployee.avatar ? (
                  <img src={profileEmployee.avatar} alt="" className="h-28 w-28 rounded-2xl object-cover shadow-lg" />
                ) : (
                  <div className="flex h-28 w-28 items-center justify-center rounded-2xl bg-gradient-to-br from-[#5B3FD4] to-[#4C35B8] text-3xl font-bold text-white shadow-lg">
                    {initialsOf(`${profileEmployee.firstName} ${profileEmployee.lastName}`)}
                  </div>
                )}
                {/* Upload button — square box with + icon, only for own profile */}
                {profileEmployee.id === myEmployeeId && (
                  <label className="absolute -bottom-2 -right-2 flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl bg-[#5B3FD4] text-white shadow-lg ring-2 ring-white transition-all hover:bg-[#4C35B8] hover:scale-110" title="Upload profile photo">
                    <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
                    </svg>
                    <input type="file" accept="image/*" className="hidden" onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      if (file.size > 5 * 1024 * 1024) { toast.error('Image must be under 5MB'); return; }
                      const loadingToast = toast.loading('Uploading photo...');
                      const reader = new FileReader();
                      reader.onload = async () => {
                        const dataUrl = reader.result as string;
                        try {
                          // Call PATCH /api/auth/me to upload the photo
                          const r = await fetch('/api/auth/me', {
                            method: 'PATCH',
                            headers: getAuthHeaders(),
                            body: JSON.stringify({ avatar: dataUrl }),
                          });
                          const d = await r.json();
                          if (!r.ok) throw new Error(d.error || 'Failed');

                          // Check if photo is pending approval
                          if (d.avatarPending) {
                            toast.success('Photo submitted — pending HR/Admin approval. It will appear once approved.', { id: loadingToast });
                          } else {
                            toast.success('Profile photo updated successfully!', { id: loadingToast });
                          }

                          // Update the profile modal immediately with the new photo
                          // (even if pending — the user sees their own upload)
                          setProfileEmployee(prev => prev ? { ...prev, avatar: dataUrl } : prev);
                          fetchRooms();
                        } catch {
                          toast.error('Failed to upload photo', { id: loadingToast });
                        }
                      };
                      reader.readAsDataURL(file);
                    }} />
                  </label>
                )}
              </div>
              {profileEmployee.id === myEmployeeId && (
                <p className="mt-2 text-center text-xs text-[#5B3FD4] font-medium">Click + to upload your photo</p>
              )}
            </div>
            {/* Name + Status */}
            <div className="mb-4 text-center">
              <p className="text-lg font-bold text-[#1B1D21]">{profileEmployee.firstName} {profileEmployee.lastName}</p>
              <div className="mt-1 flex items-center justify-center gap-1.5 text-xs">
                {onlineUsers.has(profileEmployee.id) ? (
                  <>
                    <span className="h-2 w-2 rounded-full bg-[#22C55E]" />
                    <span className="text-[#22C55E]">Online</span>
                  </>
                ) : (
                  <>
                    <span className="h-2 w-2 rounded-full bg-[#9CA3AF]" />
                    <span className="text-[#9CA3AF]">{formatLastSeen(profileEmployee.lastSeenAt)}</span>
                  </>
                )}
              </div>
            </div>
            {/* Details */}
            <div className="space-y-2 rounded-lg bg-[#F5F6FA] p-3">
              <div className="flex items-center gap-2 text-xs">
                <TbUser className="h-4 w-4 text-[#5B3FD4]" />
                <span className="text-[#6E7079]">Email:</span>
                <span className="font-medium text-[#1B1D21]">{profileEmployee.email}</span>
              </div>
              {profileEmployee.status && (
                <div className="flex items-center gap-2 text-xs">
                  <TbCheck className="h-4 w-4 text-[#5B3FD4]" />
                  <span className="text-[#6E7079]">Status:</span>
                  <span className="font-medium text-[#1B1D21] capitalize">{profileEmployee.status}</span>
                </div>
              )}
            </div>
            {/* Block/Unblock button */}
            {(() => {
              const isBlocked = blockedUserIds.has(profileEmployee.id);
              return (
                <button
                  onClick={() => { isBlocked ? handleUnblockUser(profileEmployee.id) : handleBlockUser(profileEmployee.id); }}
                  className={`mt-4 flex w-full items-center justify-center gap-2 rounded-lg py-2.5 text-sm font-semibold text-white transition-all ${
                    isBlocked ? 'bg-green-500 hover:bg-green-600' : 'bg-red-500 hover:bg-red-600'
                  }`}
                >
                  <TbBan className="h-4 w-4" />
                  {isBlocked ? 'Unblock' : 'Block'} User
                </button>
              );
            })()}
          </div>
        </div>
      )}
    </div>
  );
}
