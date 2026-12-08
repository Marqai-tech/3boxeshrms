/**
 * Unified Chat Real-Time Service
 *
 * Port: 3003
 *
 * Handles ALL real-time chat functionality:
 *   - Message delivery (message:new)
 *   - Notifications (notification:new)
 *   - Presence (user:online, user:offline)
 *   - Typing indicators (typing:start, typing:stop)
 *   - Read receipts (message:read)
 *   - Call signaling (call:initiate, call:accept, call:reject, call:end,
 *     call:offer, call:answer, call:ice, call:mute)
 *
 * Connection format (per gateway rules):
 *   io("/?XTransformPort=3003", { auth: { token: "tb_token" } })
 *
 * Internal broadcast endpoint:
 *   POST /broadcast
 *   Headers: { x-internal-secret: <CHAT_BROADCAST_SECRET> }
 *   Body: { event, roomId, payload }
 *   This is called by Next.js API routes after saving a message to the DB.
 */

import { createServer, IncomingMessage, ServerResponse } from 'http';
import { Server, Socket } from 'socket.io';
import { jwtVerify } from 'jose';

const PORT = 3003;
const JWT_SECRET = process.env.JWT_SECRET || '3boxes-hrms-fallback-secret';
const BROADCAST_SECRET = process.env.CHAT_BROADCAST_SECRET || 'chat-broadcast-secret-dev';
const secretKey = new TextEncoder().encode(JWT_SECRET);

interface UserAuth {
  userId: string;
  employeeId: string;
  role: string;
  tenantId?: string;
}

// Track online users: employeeId → Set<socketId> (multi-device support)
const onlineUsers = new Map<string, Set<string>>();
// Track active calls: callId → { callerId, calleeId, status, callType }
const activeCalls = new Map<string, { callerId: string; calleeId: string; status: string; callType: string }>();

async function verifyToken(token: string): Promise<UserAuth | null> {
  try {
    const { payload } = await jwtVerify(token, secretKey);
    return {
      userId: payload.userId as string,
      employeeId: (payload.employeeId as string) || (payload.userId as string),
      role: (payload.role as string) || 'employee',
      tenantId: payload.tenantId as string | undefined,
    };
  } catch {
    return null;
  }
}

function markOnline(employeeId: string, socketId: string) {
  if (!onlineUsers.has(employeeId)) {
    onlineUsers.set(employeeId, new Set());
  }
  onlineUsers.get(employeeId)!.add(socketId);
}

function markOffline(employeeId: string, socketId: string) {
  const sockets = onlineUsers.get(employeeId);
  if (sockets) {
    sockets.delete(socketId);
    if (sockets.size === 0) {
      onlineUsers.delete(employeeId);
      const lastSeenAt = new Date().toISOString();
      // Notify everyone that this user went offline + when they were last seen
      io.emit('user:offline', { employeeId, lastSeenAt });
    }
  }
}

function isOnline(employeeId: string): boolean {
  const sockets = onlineUsers.get(employeeId);
  return !!sockets && sockets.size > 0;
}

function emitToUser(employeeId: string, event: string, data: unknown) {
  const sockets = onlineUsers.get(employeeId);
  if (sockets) {
    for (const socketId of sockets) {
      io.to(socketId).emit(event, data);
    }
  }
}

const httpServer = createServer(async (req: IncomingMessage, res: ServerResponse) => {
  // Health check
  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', online: onlineUsers.size, port: PORT }));
    return;
  }

  // Internal broadcast endpoint — called by Next.js API routes
  if (req.method === 'POST' && req.url === '/broadcast') {
    const secret = req.headers['x-internal-secret'];
    if (secret !== BROADCAST_SECRET) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized' }));
      return;
    }

    let body = '';
    for await (const chunk of req) {
      body += chunk.toString();
    }

    try {
      const { event, roomId, payload, recipientIds } = JSON.parse(body);

      if (recipientIds && Array.isArray(recipientIds)) {
        // Send to specific users (for notifications)
        for (const employeeId of recipientIds) {
          emitToUser(employeeId, event, payload);
        }
      } else if (roomId) {
        // Broadcast to a room
        io.to(`room:${roomId}`).emit(event, payload);
      } else {
        // Broadcast to all
        io.emit(event, payload);
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, delivered: true }));
    } catch (err) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid JSON' }));
    }
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Not found' }));
});

const io = new Server(httpServer, {
  cors: { origin: '*', methods: ['GET', 'POST'] },
  // Use default path (/socket.io/) — the gateway forwards all requests to the root,
  // and socket.io's engine.io protocol uses /socket.io/ internally.
  // The HTTP handler runs first for non-socket.io requests (health, broadcast).
});

// ─── Auth middleware ───
io.use(async (socket: Socket, next) => {
  const token = (socket.handshake.auth as { token?: string })?.token;
  if (!token) {
    return next(new Error('No token provided'));
  }
  const auth = await verifyToken(token);
  if (!auth) {
    return next(new Error('Invalid token'));
  }
  (socket.data as UserAuth) = auth;
  next();
});

io.on('connection', (socket: Socket) => {
  const auth = socket.data as UserAuth;
  const myEmployeeId = auth.employeeId;

  // ─── Presence: mark online ───
  markOnline(myEmployeeId, socket.id);
  // Send the list of ALL currently online users to the newly connected user
  // (so they know who was already online before they connected)
  const onlineList = Array.from(onlineUsers.keys());
  socket.emit('online:list', onlineList);
  // Broadcast to everyone else that this user is now online
  // IMPORTANT: send the employeeId as a STRING, not an object
  socket.broadcast.emit('user:online', myEmployeeId);
  console.log(`[chat-realtime] User connected: ${myEmployeeId} (${onlineUsers.size} online)`);

  // ─── Join a chat room ───
  socket.on('room:join', (roomId: string) => {
    socket.join(`room:${roomId}`);
    console.log(`[chat-realtime] ${myEmployeeId} joined room ${roomId}`);
  });

  // ─── Leave a chat room ───
  socket.on('room:leave', (roomId: string) => {
    socket.leave(`room:${roomId}`);
  });

  // ─── Typing indicator ───
  socket.on('typing:start', (data: { roomId: string }) => {
    socket.to(`room:${data.roomId}`).emit('typing:start', { roomId: data.roomId, employeeId: myEmployeeId });
  });

  socket.on('typing:stop', (data: { roomId: string }) => {
    socket.to(`room:${data.roomId}`).emit('typing:stop', { roomId: data.roomId, employeeId: myEmployeeId });
  });

  // ─── Read receipt ───
  socket.on('message:read', (data: { roomId: string; messageIds: string[] }) => {
    socket.to(`room:${data.roomId}`).emit('message:read', {
      roomId: data.roomId,
      readerId: myEmployeeId,
      messageIds: data.messageIds,
    });
  });

  // ─── Reactions ───
  socket.on('reaction:add', (data: { roomId: string; messageId: string; emoji: string }) => {
    socket.to(`room:${data.roomId}`).emit('reaction:add', {
      roomId: data.roomId,
      messageId: data.messageId,
      emoji: data.emoji,
      userId: myEmployeeId,
    });
  });

  socket.on('reaction:remove', (data: { roomId: string; messageId: string; emoji: string }) => {
    socket.to(`room:${data.roomId}`).emit('reaction:remove', {
      roomId: data.roomId,
      messageId: data.messageId,
      emoji: data.emoji,
      userId: myEmployeeId,
    });
  });

  // ═══ CALL SIGNALING ═══

  // ─── Initiate a call ───
  socket.on('call:initiate', (data: { callId: string; calleeId: string; callType: 'audio' | 'video'; callerName?: string; callerAvatar?: string | null }) => {
    const { callId, calleeId, callType, callerName, callerAvatar } = data;

    if (!isOnline(calleeId)) {
      socket.emit('call:failed', { callId, reason: 'User is offline' });
      return;
    }

    activeCalls.set(callId, { callerId: myEmployeeId, calleeId, status: 'ringing', callType });

    // Notify callee of incoming call
    emitToUser(calleeId, 'call:incoming', {
      callId,
      callerId: myEmployeeId,
      callerName: callerName || 'Unknown',
      callerAvatar: callerAvatar || null,
      callType,
    });

    console.log(`[chat-realtime] Call ${callId}: ${myEmployeeId} → ${calleeId} (${callType})`);
  });

  // ─── Accept a call ───
  socket.on('call:accept', (data: { callId: string }) => {
    const call = activeCalls.get(data.callId);
    if (!call) {
      socket.emit('call:failed', { callId: data.callId, reason: 'Call not found' });
      return;
    }
    call.status = 'connected';
    emitToUser(call.callerId, 'call:accepted', { callId: data.callId });
    console.log(`[chat-realtime] Call ${data.callId}: accepted by ${myEmployeeId}`);
  });

  // ─── Reject a call ───
  socket.on('call:reject', (data: { callId: string }) => {
    const call = activeCalls.get(data.callId);
    if (!call) return;
    emitToUser(call.callerId, 'call:rejected', { callId: data.callId });
    activeCalls.delete(data.callId);
    console.log(`[chat-realtime] Call ${data.callId}: rejected by ${myEmployeeId}`);
  });

  // ─── End a call ───
  socket.on('call:end', (data: { callId: string }) => {
    const call = activeCalls.get(data.callId);
    if (!call) return;
    const otherId = call.callerId === myEmployeeId ? call.calleeId : call.callerId;
    emitToUser(otherId, 'call:ended', { callId: data.callId });
    activeCalls.delete(data.callId);
    console.log(`[chat-realtime] Call ${data.callId}: ended by ${myEmployeeId}`);
  });

  // ─── SDP Offer ───
  socket.on('call:offer', (data: { callId: string; sdp: RTCSessionDescriptionInit }) => {
    const call = activeCalls.get(data.callId);
    if (!call) return;
    emitToUser(call.calleeId, 'call:offer', data);
  });

  // ─── SDP Answer ───
  socket.on('call:answer', (data: { callId: string; sdp: RTCSessionDescriptionInit }) => {
    const call = activeCalls.get(data.callId);
    if (!call) return;
    emitToUser(call.callerId, 'call:answer', data);
  });

  // ─── ICE Candidate ───
  socket.on('call:ice', (data: { callId: string; candidate: RTCIceCandidateInit }) => {
    const call = activeCalls.get(data.callId);
    if (!call) return;
    const otherId = call.callerId === myEmployeeId ? call.calleeId : call.callerId;
    emitToUser(otherId, 'call:ice', data);
  });

  // ─── Mute/Unmute notification ───
  socket.on('call:mute', (data: { callId: string; isMuted: boolean; kind: 'audio' | 'video' }) => {
    const call = activeCalls.get(data.callId);
    if (!call) return;
    const otherId = call.callerId === myEmployeeId ? call.calleeId : call.callerId;
    emitToUser(otherId, 'call:mute', data);
  });

  // ─── Disconnect ───
  socket.on('disconnect', () => {
    markOffline(myEmployeeId, socket.id);
    // End any active calls involving this user
    for (const [callId, call] of activeCalls.entries()) {
      if (call.callerId === myEmployeeId || call.calleeId === myEmployeeId) {
        const otherId = call.callerId === myEmployeeId ? call.calleeId : call.callerId;
        emitToUser(otherId, 'call:ended', { callId, reason: 'User disconnected' });
        activeCalls.delete(callId);
      }
    }
    console.log(`[chat-realtime] User disconnected: ${myEmployeeId} (${onlineUsers.size} online)`);
  });
});

httpServer.listen(PORT, () => {
  console.log(`[chat-realtime] Unified real-time service running on port ${PORT}`);
  console.log(`[chat-realtime] Health: http://localhost:${PORT}/health`);
  console.log(`[chat-realtime] Broadcast: POST http://localhost:${PORT}/broadcast`);
});
