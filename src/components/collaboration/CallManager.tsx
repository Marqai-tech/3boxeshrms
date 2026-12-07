'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { io, Socket } from 'socket.io-client';
import {
  TbPhone, TbPhoneOff, TbMicrophone, TbMicrophoneOff,
  TbVideo, TbVideoOff, TbUser,
} from 'react-icons/tb';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/store/authStore';

interface CallState {
  status: 'idle' | 'calling' | 'ringing' | 'connected' | 'ended';
  callId: string | null;
  callerId: string | null;
  calleeId: string | null;
  callType: 'audio' | 'video';
  isMuted: boolean;
  isVideoOff: boolean;
}

interface CallModalProps {
  callState: CallState;
  onEnd: () => void;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  onToggleMute: () => void;
  onToggleVideo: () => void;
  onAccept?: () => void;
  onReject?: () => void;
}

/**
 * Call overlay UI — shows the call state, local/remote video, and controls.
 */
export function CallModal({ callState, onEnd, localStream, remoteStream, onToggleMute, onToggleVideo, onAccept, onReject }: CallModalProps) {
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const { user } = useAuthStore();

  useEffect(() => {
    if (localVideoRef.current && localStream) {
      localVideoRef.current.srcObject = localStream;
    }
  }, [localStream]);

  useEffect(() => {
    if (remoteVideoRef.current && remoteStream) {
      remoteVideoRef.current.srcObject = remoteStream;
    }
  }, [remoteStream]);

  if (callState.status === 'idle') return null;

  const isIncoming = callState.status === 'ringing' && callState.calleeId === user?.id;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80">
      <div className="relative flex h-full w-full flex-col items-center justify-center">
        {/* Remote video (full screen for video calls) */}
        {callState.callType === 'video' && callState.status === 'connected' && (
          <video
            ref={remoteVideoRef}
            autoPlay
            playsInline
            className="absolute inset-0 h-full w-full object-cover"
          />
        )}

        {/* Local video (picture-in-picture) */}
        {callState.callType === 'video' && localStream && (
          <video
            ref={localVideoRef}
            autoPlay
            playsInline
            muted
            className="absolute bottom-24 right-4 z-10 h-32 w-44 rounded-xl border-2 border-white/20 object-cover shadow-lg sm:h-40 sm:w-56"
          />
        )}

        {/* Call info */}
        <div className="z-10 flex flex-col items-center gap-4">
          {/* Avatar */}
          <div className="flex h-24 w-24 items-center justify-center rounded-full bg-gradient-to-br from-[#6366F1] to-[#5B3FD4] text-white shadow-2xl">
            <TbUser className="h-12 w-12" />
          </div>

          {/* Status text */}
          <div className="text-center">
            <p className="text-lg font-semibold text-white">
              {callState.status === 'calling' && 'Calling...'}
              {callState.status === 'ringing' && (isIncoming ? 'Incoming call' : 'Ringing...')}
              {callState.status === 'connected' && 'Connected'}
              {callState.status === 'ended' && 'Call ended'}
            </p>
            <p className="mt-1 text-sm text-white/60">
              {callState.callType === 'video' ? 'Video call' : 'Audio call'}
            </p>
          </div>
        </div>

        {/* Controls */}
        <div className="absolute bottom-8 z-10 flex items-center gap-4">
          {/* Incoming call: Accept / Reject */}
          {isIncoming && (
            <>
              <button
                onClick={onAccept}
                className="flex h-14 w-14 items-center justify-center rounded-full bg-green-500 text-white shadow-lg transition-all hover:bg-green-600"
                title="Accept"
              >
                <TbPhone className="h-6 w-6" />
              </button>
              <button
                onClick={onReject}
                className="flex h-14 w-14 items-center justify-center rounded-full bg-red-500 text-white shadow-lg transition-all hover:bg-red-600"
                title="Reject"
              >
                <TbPhoneOff className="h-6 w-6" />
              </button>
            </>
          )}

          {/* Active call: Mute / Video / End */}
          {(callState.status === 'connected' || callState.status === 'calling') && (
            <>
              <button
                onClick={onToggleMute}
                className={`flex h-14 w-14 items-center justify-center rounded-full text-white shadow-lg transition-all ${
                  callState.isMuted ? 'bg-red-500 hover:bg-red-600' : 'bg-white/20 hover:bg-white/30'
                }`}
                title={callState.isMuted ? 'Unmute' : 'Mute'}
              >
                {callState.isMuted ? <TbMicrophoneOff className="h-6 w-6" /> : <TbMicrophone className="h-6 w-6" />}
              </button>

              {callState.callType === 'video' && (
                <button
                  onClick={onToggleVideo}
                  className={`flex h-14 w-14 items-center justify-center rounded-full text-white shadow-lg transition-all ${
                    callState.isVideoOff ? 'bg-red-500 hover:bg-red-600' : 'bg-white/20 hover:bg-white/30'
                  }`}
                  title={callState.isVideoOff ? 'Turn on camera' : 'Turn off camera'}
                >
                  {callState.isVideoOff ? <TbVideoOff className="h-6 w-6" /> : <TbVideo className="h-6 w-6" />}
                </button>
              )}

              <button
                onClick={onEnd}
                className="flex h-14 w-14 items-center justify-center rounded-full bg-red-500 text-white shadow-lg transition-all hover:bg-red-600"
                title="End call"
              >
                <TbPhoneOff className="h-6 w-6" />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * useCall hook — manages WebRTC connection + socket.io signaling.
 * Returns the call state + functions to initiate/accept/reject/end calls.
 */
export function useCall() {
  const [callState, setCallState] = useState<CallState>({
    status: 'idle',
    callId: null,
    callerId: null,
    calleeId: null,
    callType: 'audio',
    isMuted: false,
    isVideoOff: false,
  });
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);

  const socketRef = useRef<Socket | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const { user } = useAuthStore();

  const STUN_SERVERS: RTCIceServer[] = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ];

  // Connect to signaling server
  const ensureSocket = useCallback(() => {
    if (socketRef.current?.connected) return socketRef.current;

    const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
    if (!token) return null;

    const socket = io('/?XTransformPort=3004', { auth: { token } });
    socketRef.current = socket;

    socket.on('call:incoming', (data: { callId: string; callerId: string; callType: 'audio' | 'video' }) => {
      setCallState({
        status: 'ringing',
        callId: data.callId,
        callerId: data.callerId,
        calleeId: user?.id || null,
        callType: data.callType,
        isMuted: false,
        isVideoOff: false,
      });
    });

    socket.on('call:accepted', (data: { callId: string }) => {
      setCallState(prev => ({ ...prev, status: 'connected' }));
      createOffer(data.callId);
    });

    socket.on('call:rejected', () => {
      endCall();
      toast.info('Call rejected');
    });

    socket.on('call:ended', () => {
      endCall();
    });

    socket.on('call:offer', async (data: { callId: string; sdp: RTCSessionDescriptionInit }) => {
      await handleOffer(data.callId, data.sdp);
    });

    socket.on('call:answer', async (data: { callId: string; sdp: RTCSessionDescriptionInit }) => {
      if (pcRef.current) {
        await pcRef.current.setRemoteDescription(data.sdp);
      }
    });

    socket.on('call:ice', async (data: { callId: string; candidate: RTCIceCandidateInit }) => {
      if (pcRef.current && data.candidate) {
        try {
          await pcRef.current.addIceCandidate(data.candidate);
        } catch { /* ignore */ }
      }
    });

    return socket;
  }, [user?.id]);

  const createPeerConnection = useCallback((): RTCPeerConnection => {
    const pc = new RTCPeerConnection({ iceServers: STUN_SERVERS });

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach(track => {
        pc.addTrack(track, localStreamRef.current!);
      });
    }

    const remote = new MediaStream();
    setRemoteStream(remote);

    pc.ontrack = (event) => {
      event.streams[0].getTracks().forEach(track => {
        remote.addTrack(track);
      });
    };

    pc.onicecandidate = (event) => {
      if (event.candidate && callState.callId) {
        socketRef.current?.emit('call:ice', { callId: callState.callId, candidate: event.candidate });
      }
    };

    pcRef.current = pc;
    return pc;
  }, [callState.callId]);

  const createOffer = useCallback(async (callId: string) => {
    const pc = createPeerConnection();
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    socketRef.current?.emit('call:offer', { callId, sdp: offer });
  }, [createPeerConnection]);

  const handleOffer = useCallback(async (callId: string, sdp: RTCSessionDescriptionInit) => {
    const pc = createPeerConnection();
    await pc.setRemoteDescription(sdp);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    socketRef.current?.emit('call:answer', { callId, sdp: answer });
  }, [createPeerConnection]);

  const initiateCall = useCallback(async (calleeId: string, callType: 'audio' | 'video') => {
    const socket = ensureSocket();
    if (!socket) {
      toast.error('Not connected to call service');
      return;
    }

    try {
      const constraints: MediaStreamConstraints = {
        audio: true,
        video: callType === 'video',
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      localStreamRef.current = stream;
      setLocalStream(stream);

      const callId = `call_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
      setCallState({
        status: 'calling',
        callId,
        callerId: user?.id || null,
        calleeId,
        callType,
        isMuted: false,
        isVideoOff: false,
      });

      socket.emit('call:initiate', { callId, calleeId, callType });
    } catch (err: unknown) {
      toast.error(err instanceof Error ? `Media error: ${err.message}` : 'Cannot access camera/microphone');
    }
  }, [ensureSocket, user?.id]);

  const acceptCall = useCallback(async () => {
    if (!callState.callId) return;

    try {
      const constraints: MediaStreamConstraints = {
        audio: true,
        video: callState.callType === 'video',
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      localStreamRef.current = stream;
      setLocalStream(stream);

      socketRef.current?.emit('call:accept', { callId: callState.callId });
      setCallState(prev => ({ ...prev, status: 'connected' }));
    } catch (err: unknown) {
      toast.error(err instanceof Error ? `Media error: ${err.message}` : 'Cannot access camera/microphone');
      endCall();
    }
  }, [callState.callId, callState.callType]);

  const rejectCall = useCallback(() => {
    if (callState.callId) {
      socketRef.current?.emit('call:reject', { callId: callState.callId });
    }
    endCall();
  }, [callState.callId]);

  const endCall = useCallback(() => {
    if (callState.callId) {
      socketRef.current?.emit('call:end', { callId: callState.callId });
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach(track => track.stop());
      localStreamRef.current = null;
    }
    if (pcRef.current) {
      pcRef.current.close();
      pcRef.current = null;
    }
    setLocalStream(null);
    setRemoteStream(null);
    setCallState({
      status: 'idle',
      callId: null,
      callerId: null,
      calleeId: null,
      callType: 'audio',
      isMuted: false,
      isVideoOff: false,
    });
  }, [callState.callId]);

  const toggleMute = useCallback(() => {
    if (localStreamRef.current) {
      const audioTrack = localStreamRef.current.getAudioTracks()[0];
      if (audioTrack) {
        audioTrack.enabled = !audioTrack.enabled;
        setCallState(prev => ({ ...prev, isMuted: !audioTrack.enabled }));
        if (callState.callId) {
          socketRef.current?.emit('call:mute', { callId: callState.callId, isMuted: !audioTrack.enabled, kind: 'audio' });
        }
      }
    }
  }, [callState.callId]);

  const toggleVideo = useCallback(() => {
    if (localStreamRef.current) {
      const videoTrack = localStreamRef.current.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.enabled = !videoTrack.enabled;
        setCallState(prev => ({ ...prev, isVideoOff: !videoTrack.enabled }));
        if (callState.callId) {
          socketRef.current?.emit('call:mute', { callId: callState.callId, isMuted: !videoTrack.enabled, kind: 'video' });
        }
      }
    }
  }, [callState.callId]);

  useEffect(() => {
    ensureSocket();
    return () => {
      socketRef.current?.disconnect();
    };
  }, [ensureSocket]);

  return {
    callState,
    localStream,
    remoteStream,
    initiateCall,
    acceptCall,
    rejectCall,
    endCall,
    toggleMute,
    toggleVideo,
  };
}
