/**
 * Call Signaling Service — WebRTC signaling for audio/video calls
 *
 * Port: 3004
 *
 * Handles:
 *   - JWT authentication via tb_token in handshake auth
 *   - Call initiation (caller → callee)
 *   - Call acceptance/rejection
 *   - SDP offer/answer exchange
 *   - ICE candidate exchange
 *   - Call end
 *   - Mute/unmute notifications
 *
 * Connection format (per gateway rules):
 *   io("/?XTransformPort=3004", { auth: { token: "tb_token" } })
 */

import { createServer } from 'http';
import { Server } from 'socket.io';
import { jwtVerify, createRemoteJWKSet } from 'jose';

const PORT = 3004;
const JWT_SECRET = process.env.JWT_SECRET || '3boxes-hrms-fallback-secret';
const secretKey = new TextEncoder().encode(JWT_SECRET);

interface AuthenticatedSocket {
  userId: string;
  employeeId: string;
  role: string;
}

// Track online users: employeeId → socketId
const onlineUsers = new Map<string, string>();
// Track active calls: callId → { callerId, calleeId, status }
const activeCalls = new Map<string, { callerId: string; calleeId: string; status: string; callType: string }>();

async function verifyToken(token: string): Promise<AuthenticatedSocket | null> {
  try {
    const { payload } = await jwtVerify(token, secretKey);
    return {
      userId: payload.userId as string,
      employeeId: (payload.employeeId as string) || (payload.userId as string),
      role: (payload.role as string) || 'employee',
    };
  } catch {
    return null;
  }
}

const httpServer = createServer();
const io = new Server(httpServer, {
  cors: { origin: '*', methods: ['GET', 'POST'] },
  path: '/',
});

io.use(async (socket, next) => {
  const token = socket.handshake.auth?.token as string;
  if (!token) {
    return next(new Error('No token provided'));
  }
  const auth = await verifyToken(token);
  if (!auth) {
    return next(new Error('Invalid token'));
  }
  (socket.data as AuthenticatedSocket) = auth;
  next();
});

io.on('connection', (socket) => {
  const auth = socket.data as AuthenticatedSocket;
  const myEmployeeId = auth.employeeId;

  // Register online presence
  onlineUsers.set(myEmployeeId, socket.id);
  console.log(`[call-signaling] User connected: ${myEmployeeId} (socket: ${socket.id})`);

  // Join personal room for receiving calls
  socket.join(`user:${myEmployeeId}`);

  // ─── Initiate a call ───
  socket.on('call:initiate', (data: { callId: string; calleeId: string; callType: 'audio' | 'video' }) => {
    const { callId, calleeId, callType } = data;
    const calleeSocketId = onlineUsers.get(calleeId);

    if (!calleeSocketId) {
      socket.emit('call:failed', { callId, reason: 'User is offline' });
      return;
    }

    activeCalls.set(callId, { callerId: myEmployeeId, calleeId, status: 'ringing', callType });

    // Notify callee of incoming call
    io.to(`user:${calleeId}`).emit('call:incoming', {
      callId,
      callerId: myEmployeeId,
      callType,
    });

    console.log(`[call-signaling] Call ${callId}: ${myEmployeeId} → ${calleeId} (${callType})`);
  });

  // ─── Accept a call ───
  socket.on('call:accept', (data: { callId: string }) => {
    const { callId } = data;
    const call = activeCalls.get(callId);
    if (!call) {
      socket.emit('call:failed', { callId, reason: 'Call not found' });
      return;
    }

    call.status = 'connected';
    io.to(`user:${call.callerId}`).emit('call:accepted', { callId });
    console.log(`[call-signaling] Call ${callId}: accepted by ${myEmployeeId}`);
  });

  // ─── Reject a call ───
  socket.on('call:reject', (data: { callId: string }) => {
    const { callId } = data;
    const call = activeCalls.get(callId);
    if (!call) return;

    io.to(`user:${call.callerId}`).emit('call:rejected', { callId });
    activeCalls.delete(callId);
    console.log(`[call-signaling] Call ${callId}: rejected by ${myEmployeeId}`);
  });

  // ─── End a call ───
  socket.on('call:end', (data: { callId: string }) => {
    const { callId } = data;
    const call = activeCalls.get(callId);
    if (!call) return;

    const otherId = call.callerId === myEmployeeId ? call.calleeId : call.callerId;
    io.to(`user:${otherId}`).emit('call:ended', { callId });
    activeCalls.delete(callId);
    console.log(`[call-signaling] Call ${callId}: ended by ${myEmployeeId}`);
  });

  // ─── SDP Offer ───
  socket.on('call:offer', (data: { callId: string; sdp: RTCSessionDescriptionInit }) => {
    const call = activeCalls.get(data.callId);
    if (!call) return;
    io.to(`user:${call.calleeId}`).emit('call:offer', data);
  });

  // ─── SDP Answer ───
  socket.on('call:answer', (data: { callId: string; sdp: RTCSessionDescriptionInit }) => {
    const call = activeCalls.get(data.callId);
    if (!call) return;
    io.to(`user:${call.callerId}`).emit('call:answer', data);
  });

  // ─── ICE Candidate ───
  socket.on('call:ice', (data: { callId: string; candidate: RTCIceCandidateInit }) => {
    const call = activeCalls.get(data.callId);
    if (!call) return;
    const otherId = call.callerId === myEmployeeId ? call.calleeId : call.callerId;
    io.to(`user:${otherId}`).emit('call:ice', data);
  });

  // ─── Mute/Unmute notification ───
  socket.on('call:mute', (data: { callId: string; isMuted: boolean; kind: 'audio' | 'video' }) => {
    const call = activeCalls.get(data.callId);
    if (!call) return;
    const otherId = call.callerId === myEmployeeId ? call.calleeId : call.callerId;
    io.to(`user:${otherId}`).emit('call:mute', data);
  });

  // ─── Disconnect ───
  socket.on('disconnect', () => {
    onlineUsers.delete(myEmployeeId);
    // End any active calls involving this user
    for (const [callId, call] of activeCalls.entries()) {
      if (call.callerId === myEmployeeId || call.calleeId === myEmployeeId) {
        const otherId = call.callerId === myEmployeeId ? call.calleeId : call.callerId;
        io.to(`user:${otherId}`).emit('call:ended', { callId, reason: 'User disconnected' });
        activeCalls.delete(callId);
      }
    }
    console.log(`[call-signaling] User disconnected: ${myEmployeeId}`);
  });
});

httpServer.listen(PORT, () => {
  console.log(`[call-signaling] Server running on port ${PORT}`);
});
