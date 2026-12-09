'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import {
  TbPhone, TbPhoneOff, TbMicrophone, TbMicrophoneOff,
  TbVideo, TbVideoOff, TbUser,
} from 'react-icons/tb';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/store/authStore';
import { useChatRealtime } from '@/lib/chat-realtime-client';

interface CallState {
  status: 'idle' | 'calling' | 'ringing' | 'connected' | 'ended';
  callId: string | null;
  callerId: string | null;
  callerName: string;
  callerAvatar: string | null;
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
          {callState.callerAvatar ? (
            <img src={callState.callerAvatar} alt="" className="h-24 w-24 rounded-full object-cover shadow-2xl" />
          ) : (
            <div className="flex h-24 w-24 items-center justify-center rounded-full bg-gradient-to-br from-[#6366F1] to-[#5B3FD4] text-white shadow-2xl">
              <TbUser className="h-12 w-12" />
            </div>
          )}

          {/* Name + Status */}
          <div className="text-center">
            <p className="text-lg font-semibold text-white">
              {callState.callerName || 'Call'}
            </p>
            <p className="mt-1 text-sm text-white/60">
              {callState.status === 'calling' && 'Calling...'}
              {callState.status === 'ringing' && (isIncoming ? 'Incoming call' : 'Ringing...')}
              {callState.status === 'connected' && 'Connected'}
              {callState.status === 'ended' && 'Call ended'}
            </p>
            <p className="mt-0.5 text-xs text-white/40">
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

const STUN_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

/**
 * useCall hook — manages WebRTC connection via the unified real-time service.
 * Uses the useChatRealtime hook for signaling (port 3003).
 */
export function useCall() {
  const [callState, setCallState] = useState<CallState>({
    status: 'idle',
    callId: null,
    callerId: null,
    callerName: '',
    callerAvatar: null,
    calleeId: null,
    callType: 'audio',
    isMuted: false,
    isVideoOff: false,
  });
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const callStateRef = useRef(callState);
  callStateRef.current = callState;

  const { user } = useAuthStore();

  // Create peer connection — used by both caller and callee
  const createPeerConnection = useCallback((): RTCPeerConnection => {
    const pc = new RTCPeerConnection({ iceServers: STUN_SERVERS });

    // Add local tracks
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach(track => {
        pc.addTrack(track, localStreamRef.current!);
      });
    }

    // Receive remote tracks
    const remote = new MediaStream();
    setRemoteStream(remote);

    pc.ontrack = (event) => {
      event.streams[0].getTracks().forEach(track => {
        remote.addTrack(track);
      });
    };

    pc.onicecandidate = (event) => {
      if (event.candidate && callStateRef.current.callId) {
        // Send ICE candidate via the real-time socket
        // We'll use a custom event to avoid circular dependency
        window.dispatchEvent(new CustomEvent('call:send-ice', {
          detail: { callId: callStateRef.current.callId, candidate: event.candidate }
        }));
      }
    };

    pcRef.current = pc;
    return pc;
  }, []);

  // Handle incoming call offer (callee side)
  const handleCallOffer = useCallback(async (data: { callId: string; sdp: RTCSessionDescriptionInit }) => {
    const pc = createPeerConnection();
    await pc.setRemoteDescription(data.sdp);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    // Send answer via custom event
    window.dispatchEvent(new CustomEvent('call:send-answer', {
      detail: { callId: data.callId, sdp: answer }
    }));
  }, [createPeerConnection]);

  // Handle call accepted (caller side) — create offer
  const handleCallAccepted = useCallback(async (data: { callId: string }) => {
    setCallState(prev => ({ ...prev, status: 'connected' }));
    const pc = createPeerConnection();
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    // Send offer via custom event
    window.dispatchEvent(new CustomEvent('call:send-offer', {
      detail: { callId: data.callId, sdp: offer }
    }));
  }, [createPeerConnection]);

  // Handle call answer (caller side)
  const handleCallAnswer = useCallback(async (data: { callId: string; sdp: RTCSessionDescriptionInit }) => {
    if (pcRef.current) {
      await pcRef.current.setRemoteDescription(data.sdp);
    }
  }, []);

  // Handle ICE candidate from remote
  const handleCallIce = useCallback(async (data: { callId: string; candidate: RTCIceCandidateInit }) => {
    if (pcRef.current && data.candidate) {
      try {
        await pcRef.current.addIceCandidate(data.candidate);
      } catch { /* ignore */ }
    }
  }, []);

  // Use the real-time hook for signaling
  const realtime = useChatRealtime({
    onCallIncoming: (data) => {
      setCallState({
        status: 'ringing',
        callId: data.callId,
        callerId: data.callerId,
        callerName: data.callerName,
        callerAvatar: data.callerAvatar,
        calleeId: user?.id || null,
        callType: data.callType,
        isMuted: false,
        isVideoOff: false,
      });
    },
    onCallAccepted: handleCallAccepted,
    onCallRejected: () => {
      toast.info('Call rejected');
      endCall();
    },
    onCallEnded: () => {
      endCall();
    },
    onCallOffer: handleCallOffer,
    onCallAnswer: handleCallAnswer,
    onCallIce: handleCallIce,
    onCallFailed: (data) => {
      toast.error(data.reason);
      endCall();
    },
  });

  // Listen for custom events from createPeerConnection to send signaling data
  useEffect(() => {
    const sendOffer = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      realtime.sendCallOffer(detail.callId, detail.sdp);
    };
    const sendAnswer = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      realtime.sendCallAnswer(detail.callId, detail.sdp);
    };
    const sendIce = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      realtime.sendCallIce(detail.callId, detail.candidate);
    };

    window.addEventListener('call:send-offer', sendOffer as EventListener);
    window.addEventListener('call:send-answer', sendAnswer as EventListener);
    window.addEventListener('call:send-ice', sendIce as EventListener);

    return () => {
      window.removeEventListener('call:send-offer', sendOffer as EventListener);
      window.removeEventListener('call:send-answer', sendAnswer as EventListener);
      window.removeEventListener('call:send-ice', sendIce as EventListener);
    };
  }, [realtime]);

  // Initiate a call
  const initiateCall = useCallback(async (calleeId: string, callType: 'audio' | 'video', callerName?: string, callerAvatar?: string | null, calleeName?: string, calleeAvatar?: string | null) => {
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
        // Show the CALLEE's name (the person you're calling), not your own name
        callerName: calleeName || 'Calling...',
        callerAvatar: calleeAvatar || null,
        calleeId,
        callType,
        isMuted: false,
        isVideoOff: false,
      });

      realtime.initiateCall(callId, calleeId, callType, callerName, callerAvatar);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? `Media error: ${err.message}` : 'Cannot access camera/microphone');
    }
  }, [realtime, user?.id]);

  // Accept incoming call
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

      realtime.acceptCall(callState.callId);
      setCallState(prev => ({ ...prev, status: 'connected' }));
    } catch (err: unknown) {
      toast.error(err instanceof Error ? `Media error: ${err.message}` : 'Cannot access camera/microphone');
      endCall();
    }
  }, [callState.callId, callState.callType, realtime]);

  // Reject call
  const rejectCall = useCallback(() => {
    if (callState.callId) {
      realtime.rejectCall(callState.callId);
    }
    endCall();
  }, [callState.callId, realtime]);

  // End call
  const endCall = useCallback(() => {
    if (callStateRef.current.callId) {
      realtime.endCall(callStateRef.current.callId);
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
      callerName: '',
      callerAvatar: null,
      calleeId: null,
      callType: 'audio',
      isMuted: false,
      isVideoOff: false,
    });
  }, [realtime]);

  // Toggle mute
  const toggleMute = useCallback(() => {
    if (localStreamRef.current) {
      const audioTrack = localStreamRef.current.getAudioTracks()[0];
      if (audioTrack) {
        audioTrack.enabled = !audioTrack.enabled;
        setCallState(prev => ({ ...prev, isMuted: !audioTrack.enabled }));
        if (callStateRef.current.callId) {
          realtime.sendCallMute(callStateRef.current.callId, !audioTrack.enabled, 'audio');
        }
      }
    }
  }, [realtime]);

  // Toggle video
  const toggleVideo = useCallback(() => {
    if (localStreamRef.current) {
      const videoTrack = localStreamRef.current.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.enabled = !videoTrack.enabled;
        setCallState(prev => ({ ...prev, isVideoOff: !videoTrack.enabled }));
        if (callStateRef.current.callId) {
          realtime.sendCallMute(callStateRef.current.callId, !videoTrack.enabled, 'video');
        }
      }
    }
  }, [realtime]);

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
    isConnected: realtime.isConnected,
  };
}
