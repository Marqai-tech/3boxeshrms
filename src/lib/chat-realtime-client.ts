'use client';

import { useEffect, useRef, useCallback, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { useAuthStore } from '@/store/authStore';

interface RealtimeMessage {
  id: string;
  roomId: string;
  senderId: string;
  body: string;
  createdAt: string;
  sender: { id: string; firstName: string; lastName: string; avatar?: string | null; email: string };
  attachments?: string | null;
  isEdited?: boolean;
  isDeleted?: boolean;
}

interface RealtimeNotification {
  roomId: string;
  senderId: string;
  senderName: string;
  senderAvatar?: string | null;
  messagePreview: string;
  unreadCount: number;
}

interface UseChatRealtimeOptions {
  onMessageNew?: (message: RealtimeMessage) => void;
  onNotification?: (notification: RealtimeNotification) => void;
  onUserOnline?: (employeeId: string) => void;
  onUserOffline?: (employeeId: string, lastSeenAt?: string) => void;
  onTypingStart?: (data: { roomId: string; employeeId: string }) => void;
  onTypingStop?: (data: { roomId: string; employeeId: string }) => void;
  onMessageRead?: (data: { roomId: string; readerId: string; messageIds: string[] }) => void;
  onReactionAdd?: (data: { roomId: string; messageId: string; emoji: string; userId: string }) => void;
  onReactionRemove?: (data: { roomId: string; messageId: string; emoji: string; userId: string }) => void;
  // Call events
  onCallIncoming?: (data: { callId: string; callerId: string; callerName: string; callerAvatar: string | null; callType: 'audio' | 'video' }) => void;
  onCallAccepted?: (data: { callId: string }) => void;
  onCallRejected?: (data: { callId: string }) => void;
  onCallEnded?: (data: { callId: string; reason?: string }) => void;
  onCallOffer?: (data: { callId: string; sdp: RTCSessionDescriptionInit }) => void;
  onCallAnswer?: (data: { callId: string; sdp: RTCSessionDescriptionInit }) => void;
  onCallIce?: (data: { callId: string; candidate: RTCIceCandidateInit }) => void;
  onCallMute?: (data: { callId: string; isMuted: boolean; kind: 'audio' | 'video' }) => void;
  onCallFailed?: (data: { callId: string; reason: string }) => void;
}

/**
 * useChatRealtime — connects to the unified real-time service on port 3003.
 *
 * Automatically:
 *   - Authenticates via tb_token JWT
 *   - Reconnects on disconnect
 *   - Joins rooms when joinRoom() is called
 *   - Listens for message:new, notification:new, presence, typing, and call events
 *
 * Usage:
 *   const { socket, joinRoom, leaveRoom, sendTyping, isConnected } = useChatRealtime({
 *     onMessageNew: (msg) => { ... },
 *     onNotification: (notif) => { ... },
 *   });
 */
export function useChatRealtime(options: UseChatRealtimeOptions = {}) {
  const socketRef = useRef<Socket | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const { user } = useAuthStore();
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
    if (!token) return;

    // ─── Determine the socket.io server URL ───
    // In the sandbox: use '/?XTransformPort=3003' (gateway forwards to port 3003)
    // In production: use NEXT_PUBLIC_CHAT_REALTIME_URL if set, otherwise skip
    // socket.io entirely and rely on polling (the chat still works, just not instant)
    const realtimeUrl = process.env.NEXT_PUBLIC_CHAT_REALTIME_URL;
    const isSandbox = typeof window !== 'undefined' && window.location.hostname === 'localhost';

    let socketUrl: string | null = null;
    if (realtimeUrl) {
      socketUrl = realtimeUrl;
    } else if (isSandbox) {
      socketUrl = '/?XTransformPort=3003';
    }

    // If no real-time URL is available, skip socket.io — polling handles message delivery
    if (!socketUrl) {
      console.log('[chat-realtime] No real-time URL configured — using polling only');
      return;
    }

    const socket = io(socketUrl, {
      auth: { token },
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      reconnectionAttempts: 5, // Don't retry forever in production
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      setIsConnected(true);
      console.log('[chat-realtime] Connected');
    });

    socket.on('disconnect', () => {
      setIsConnected(false);
      console.log('[chat-realtime] Disconnected');
    });

    socket.on('connect_error', (err) => {
      console.warn('[chat-realtime] Connection error:', err.message);
    });

    // ─── Chat events ───
    socket.on('message:new', (message: RealtimeMessage) => {
      optionsRef.current.onMessageNew?.(message);
    });

    socket.on('notification:new', (notification: RealtimeNotification) => {
      optionsRef.current.onNotification?.(notification);
      // Also show a browser notification if permission granted
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        try {
          new Notification(notification.senderName, {
            body: notification.messagePreview,
            icon: notification.senderAvatar || undefined,
            tag: notification.roomId,
          });
        } catch { /* ignore */ }
      }
    });

    // ─── Presence: receive initial online list on connect ───
    socket.on('online:list', (employeeIds: string[]) => {
      if (Array.isArray(employeeIds)) {
        for (const id of employeeIds) {
          optionsRef.current.onUserOnline?.(id);
        }
      }
    });

    socket.on('user:online', (employeeId: string) => {
      optionsRef.current.onUserOnline?.(employeeId);
    });

    // user:offline now sends { employeeId, lastSeenAt } object
    socket.on('user:offline', (data: string | { employeeId: string; lastSeenAt: string }) => {
      // Handle both old format (string) and new format (object)
      if (typeof data === 'string') {
        optionsRef.current.onUserOffline?.(data);
      } else {
        optionsRef.current.onUserOffline?.(data.employeeId, data.lastSeenAt);
      }
    });

    socket.on('typing:start', (data: { roomId: string; employeeId: string }) => {
      optionsRef.current.onTypingStart?.(data);
    });

    socket.on('typing:stop', (data: { roomId: string; employeeId: string }) => {
      optionsRef.current.onTypingStop?.(data);
    });

    socket.on('message:read', (data: { roomId: string; readerId: string; messageIds: string[] }) => {
      optionsRef.current.onMessageRead?.(data);
    });

    // ─── Reaction events ───
    socket.on('reaction:add', (data: { roomId: string; messageId: string; emoji: string; userId: string }) => {
      optionsRef.current.onReactionAdd?.(data);
    });

    socket.on('reaction:remove', (data: { roomId: string; messageId: string; emoji: string; userId: string }) => {
      optionsRef.current.onReactionRemove?.(data);
    });

    // ─── Call events ───
    socket.on('call:incoming', (data) => {
      optionsRef.current.onCallIncoming?.(data);
    });
    socket.on('call:accepted', (data) => {
      optionsRef.current.onCallAccepted?.(data);
    });
    socket.on('call:rejected', (data) => {
      optionsRef.current.onCallRejected?.(data);
    });
    socket.on('call:ended', (data) => {
      optionsRef.current.onCallEnded?.(data);
    });
    socket.on('call:offer', (data) => {
      optionsRef.current.onCallOffer?.(data);
    });
    socket.on('call:answer', (data) => {
      optionsRef.current.onCallAnswer?.(data);
    });
    socket.on('call:ice', (data) => {
      optionsRef.current.onCallIce?.(data);
    });
    socket.on('call:mute', (data) => {
      optionsRef.current.onCallMute?.(data);
    });
    socket.on('call:failed', (data) => {
      optionsRef.current.onCallFailed?.(data);
    });

    // Request browser notification permission
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      Notification.requestPermission().catch(() => {});
    }

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [user?.id]);

  const joinRoom = useCallback((roomId: string) => {
    socketRef.current?.emit('room:join', roomId);
  }, []);

  const leaveRoom = useCallback((roomId: string) => {
    socketRef.current?.emit('room:leave', roomId);
  }, []);

  const sendTypingStart = useCallback((roomId: string) => {
    socketRef.current?.emit('typing:start', { roomId });
  }, []);

  const sendTypingStop = useCallback((roomId: string) => {
    socketRef.current?.emit('typing:stop', { roomId });
  }, []);

  const sendMessageRead = useCallback((roomId: string, messageIds: string[]) => {
    socketRef.current?.emit('message:read', { roomId, messageIds });
  }, []);

  // ─── Reaction helpers ───
  const sendReactionAdd = useCallback((roomId: string, messageId: string, emoji: string) => {
    socketRef.current?.emit('reaction:add', { roomId, messageId, emoji });
  }, []);

  const sendReactionRemove = useCallback((roomId: string, messageId: string, emoji: string) => {
    socketRef.current?.emit('reaction:remove', { roomId, messageId, emoji });
  }, []);

  // ─── Call signaling helpers ───
  const initiateCall = useCallback((callId: string, calleeId: string, callType: 'audio' | 'video', callerName?: string, callerAvatar?: string | null) => {
    socketRef.current?.emit('call:initiate', { callId, calleeId, callType, callerName, callerAvatar });
  }, []);

  const acceptCall = useCallback((callId: string) => {
    socketRef.current?.emit('call:accept', { callId });
  }, []);

  const rejectCall = useCallback((callId: string) => {
    socketRef.current?.emit('call:reject', { callId });
  }, []);

  const endCall = useCallback((callId: string) => {
    socketRef.current?.emit('call:end', { callId });
  }, []);

  const sendCallOffer = useCallback((callId: string, sdp: RTCSessionDescriptionInit) => {
    socketRef.current?.emit('call:offer', { callId, sdp });
  }, []);

  const sendCallAnswer = useCallback((callId: string, sdp: RTCSessionDescriptionInit) => {
    socketRef.current?.emit('call:answer', { callId, sdp });
  }, []);

  const sendCallIce = useCallback((callId: string, candidate: RTCIceCandidateInit) => {
    socketRef.current?.emit('call:ice', { callId, candidate });
  }, []);

  const sendCallMute = useCallback((callId: string, isMuted: boolean, kind: 'audio' | 'video') => {
    socketRef.current?.emit('call:mute', { callId, isMuted, kind });
  }, []);

  return {
    socket: socketRef.current,
    isConnected,
    joinRoom,
    leaveRoom,
    sendTypingStart,
    sendTypingStop,
    sendMessageRead,
    sendReactionAdd,
    sendReactionRemove,
    initiateCall,
    acceptCall,
    rejectCall,
    endCall,
    sendCallOffer,
    sendCallAnswer,
    sendCallIce,
    sendCallMute,
  };
}
