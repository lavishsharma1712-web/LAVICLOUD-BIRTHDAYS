import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { onSse } from '../events';
import { useApp } from '../state';
import { Avatar, Icon } from './ui';

type Kind = 'audio' | 'video';
type Role = 'caller' | 'callee';

interface Session {
  id: string;
  kind: Kind;
  role: Role;
  peerName: string;
  conversationId: string;
  status: 'ringing' | 'connecting' | 'active' | 'ended';
}

interface CallApi {
  startCall: (conversationId: string, kind: Kind, peerName: string) => Promise<void>;
  active: boolean;
}

const CallCtx = createContext<CallApi>({ startCall: async () => {}, active: false });
export const useCalls = () => useContext(CallCtx);

const ICE_SERVERS: RTCIceServer[] = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
];

export function CallProvider({ children }: { children: React.ReactNode }) {
  const { user, notify } = useApp();
  const [session, setSession] = useState<Session | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [muted, setMuted] = useState(false);
  const [cameraOn, setCameraOn] = useState(true);
  const [elapsed, setElapsed] = useState(0);

  const sessionRef = useRef<Session | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localRef = useRef<MediaStream | null>(null);
  const queuedIce = useRef<RTCIceCandidateInit[]>([]);
  const remoteReady = useRef(false);
  const localVideo = useRef<HTMLVideoElement | null>(null);
  const remoteVideo = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  const cleanup = useCallback(() => {
    try {
      pcRef.current?.getSenders().forEach((sender) => sender.track?.stop());
      pcRef.current?.close();
    } catch {
      /* ignore */
    }
    localRef.current?.getTracks().forEach((track) => track.stop());
    pcRef.current = null;
    localRef.current = null;
    remoteReady.current = false;
    queuedIce.current = [];
    setLocalStream(null);
    setRemoteStream(null);
    setSession(null);
    setMuted(false);
    setCameraOn(true);
    setElapsed(0);
  }, []);

  const createPeer = useCallback((callId: string) => {
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    pc.onicecandidate = (event) => {
      if (event.candidate) {
        api.callSignal(callId, { type: 'ice', payload: event.candidate.toJSON() }).catch(() => null);
      }
    };
    pc.ontrack = (event) => {
      const [stream] = event.streams;
      setRemoteStream(stream || new MediaStream([event.track]));
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        setSession((prev) => (prev ? { ...prev, status: 'active' } : prev));
      }
      if (pc.connectionState === 'failed') {
        notify('The call connection dropped.', 'error');
        cleanup();
      }
    };
    pcRef.current = pc;
    return pc;
  }, [cleanup, notify]);

  const getMedia = useCallback(async (kind: Kind) => {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('This browser does not expose camera or microphone access.');
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: kind === 'video' ? { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } } : false,
    });
    localRef.current = stream;
    setLocalStream(stream);
    return stream;
  }, []);

  const flushIce = useCallback(async () => {
    const pc = pcRef.current;
    if (!pc || !remoteReady.current) return;
    const pending = queuedIce.current;
    queuedIce.current = [];
    for (const candidate of pending) {
      try {
        await pc.addIceCandidate(candidate);
      } catch {
        /* stale candidate */
      }
    }
  }, []);

  const startCall = useCallback(
    async (conversationId: string, kind: Kind, peerName: string) => {
      if (sessionRef.current) {
        notify('You are already on a call.', 'error');
        return;
      }
      try {
        const { call } = await api.startCall(conversationId, kind);
        const stream = await getMedia(kind);
        const pc = createPeer(call.id);
        stream.getTracks().forEach((track) => pc.addTrack(track, stream));
        setSession({ id: call.id, kind, role: 'caller', peerName, conversationId, status: 'ringing' });
      } catch (err: any) {
        notify(err?.message || 'Could not start the call.', 'error');
        cleanup();
      }
    },
    [cleanup, createPeer, getMedia, notify],
  );

  const acceptCall = useCallback(async () => {
    const current = sessionRef.current;
    if (!current) return;
    try {
      await api.answerCall(current.id, true);
      const stream = await getMedia(current.kind);
      const pc = createPeer(current.id);
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));
      setSession({ ...current, status: 'connecting' });
    } catch (err: any) {
      notify(err?.message || 'Could not join the call.', 'error');
      api.endCall(current.id).catch(() => null);
      cleanup();
    }
  }, [cleanup, createPeer, getMedia, notify]);

  const declineCall = useCallback(async () => {
    const current = sessionRef.current;
    if (current) await api.answerCall(current.id, false).catch(() => null);
    cleanup();
  }, [cleanup]);

  const hangup = useCallback(async () => {
    const current = sessionRef.current;
    if (current) await api.endCall(current.id).catch(() => null);
    cleanup();
  }, [cleanup]);

  // Realtime signalling
  useEffect(() => {
    const off = onSse(async (event, data) => {
      const current = sessionRef.current;
      if (event === 'call:incoming') {
        if (current) {
          api.answerCall(data.call.id, false).catch(() => null);
          return;
        }
        setSession({
          id: data.call.id,
          kind: data.call.kind,
          role: 'callee',
          peerName: data.call.initiator?.displayName || data.conversationName || 'Birthday crew',
          conversationId: data.call.conversationId,
          status: 'ringing',
        });
        return;
      }
      if (!current) return;
      if (event === 'call:accepted' && data.callId === current.id && current.role === 'caller') {
        const pc = pcRef.current;
        if (!pc) return;
        setSession((prev) => (prev ? { ...prev, status: 'connecting' } : prev));
        const offer = await pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: current.kind === 'video' });
        await pc.setLocalDescription(offer);
        api.callSignal(current.id, { type: 'offer', payload: offer }).catch(() => null);
        return;
      }
      if (event === 'call:declined' && data.callId === current.id) {
        notify('Call declined.', 'error');
        cleanup();
        return;
      }
      if (event === 'call:ended' && data.callId === current.id) {
        notify('Call ended.');
        cleanup();
        return;
      }
      if (event === 'call:signal' && data.callId === current.id) {
        const pc = pcRef.current;
        if (!pc) return;
        if (data.type === 'offer') {
          await pc.setRemoteDescription(new RTCSessionDescription(data.payload));
          remoteReady.current = true;
          await flushIce();
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          api.callSignal(current.id, { type: 'answer', payload: answer }).catch(() => null);
        } else if (data.type === 'answer') {
          await pc.setRemoteDescription(new RTCSessionDescription(data.payload));
          remoteReady.current = true;
          await flushIce();
        } else if (data.type === 'ice' && data.payload) {
          if (remoteReady.current && pc.remoteDescription) {
            await pc.addIceCandidate(data.payload).catch(() => null);
          } else {
            queuedIce.current.push(data.payload);
          }
        }
      }
    });
    return off;
  }, [cleanup, flushIce, notify]);

  // Media element binding
  useEffect(() => {
    if (localVideo.current && localStream) localVideo.current.srcObject = localStream;
  }, [localStream, session?.id]);

  useEffect(() => {
    if (remoteVideo.current && remoteStream) remoteVideo.current.srcObject = remoteStream;
  }, [remoteStream, session?.id]);

  // Call timer
  useEffect(() => {
    if (session?.status !== 'active') return;
    const timer = setInterval(() => setElapsed((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, [session?.status]);

  const toggleMute = () => {
    const next = !muted;
    localRef.current?.getAudioTracks().forEach((track) => {
      track.enabled = !next;
    });
    setMuted(next);
  };

  const toggleCamera = () => {
    const next = !cameraOn;
    localRef.current?.getVideoTracks().forEach((track) => {
      track.enabled = next;
    });
    setCameraOn(next);
  };

  const mmss = `${String(Math.floor(elapsed / 60)).padStart(2, '0')}:${String(elapsed % 60).padStart(2, '0')}`;

  return (
    <CallCtx.Provider value={{ startCall, active: !!session }}>
      {children}
      {session ? (
        <div className="call-overlay" role="dialog" aria-modal="true" aria-label={`${session.kind} call`}>
          <div className="call-card">
            <div className="call-stage">
              {session.kind === 'video' ? (
                <video ref={remoteVideo} className="remote-video" autoPlay playsInline />
              ) : null}
              {session.kind === 'video' && !remoteStream ? (
                <div className="call-placeholder">
                  <div className="pulse">
                    <Avatar user={{ displayName: session.peerName }} size={62} />
                  </div>
                  <div>
                    <b>{session.peerName}</b>
                    <p className="tiny" style={{ marginTop: 4 }}>
                      {session.status === 'ringing' ? 'Ringing…' : 'Connecting secure media…'}
                    </p>
                  </div>
                </div>
              ) : null}
              {session.kind === 'audio' ? (
                <div className="call-placeholder">
                  <div className="pulse">
                    <Avatar user={{ displayName: session.peerName }} size={62} />
                  </div>
                  <div>
                    <b>{session.peerName}</b>
                    <p className="tiny" style={{ marginTop: 4 }}>
                      {session.status === 'ringing'
                        ? session.role === 'caller'
                          ? 'Ringing…'
                          : 'Incoming voice call'
                        : `Voice call · ${mmss}`}
                    </p>
                  </div>
                </div>
              ) : null}
              {session.kind === 'video' && localStream ? (
                <div className="call-local">
                  <video ref={localVideo} autoPlay playsInline muted />
                </div>
              ) : null}
            </div>

            <div className="call-info">
              <b>{session.peerName}</b>
              <span>
                {session.status === 'active'
                  ? `${session.kind === 'video' ? 'Video' : 'Voice'} call live · ${mmss}`
                  : session.status === 'ringing'
                    ? session.role === 'caller'
                      ? 'Waiting for an answer'
                      : 'Wants to connect'
                    : 'Securing the connection'}
              </span>
            </div>

            <div className="call-controls">
              {session.role === 'callee' && session.status === 'ringing' ? (
                <>
                  <button className="call-btn accept" onClick={acceptCall} aria-label="Accept call">
                    <Icon name={session.kind === 'video' ? 'video' : 'phone'} size={22} />
                  </button>
                  <button className="call-btn hangup" onClick={declineCall} aria-label="Decline call">
                    <Icon name="x" size={22} />
                  </button>
                </>
              ) : (
                <>
                  <button className={`call-btn ${muted ? 'off' : ''}`} onClick={toggleMute} aria-label={muted ? 'Unmute' : 'Mute'}>
                    <Icon name={muted ? 'micOff' : 'mic'} size={20} />
                  </button>
                  {session.kind === 'video' ? (
                    <button
                      className={`call-btn ${cameraOn ? '' : 'off'}`}
                      onClick={toggleCamera}
                      aria-label={cameraOn ? 'Turn camera off' : 'Turn camera on'}
                    >
                      <Icon name="camera" size={20} />
                    </button>
                  ) : null}
                  <button className="call-btn hangup" onClick={hangup} aria-label="End call">
                    <Icon name="phone" size={20} />
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </CallCtx.Provider>
  );
}

export function CallButtons({
  conversationId,
  peerName,
  compact = false,
}: {
  conversationId: string;
  peerName: string;
  compact?: boolean;
}) {
  const { startCall } = useCalls();
  const { user } = useApp();
  return (
    <div className="row" style={{ gap: 6 }}>
      <button
        className={compact ? 'icon-btn' : 'btn btn-ghost btn-sm'}
        onClick={() => startCall(conversationId, 'audio', peerName)}
        title={`Voice call ${peerName}`}
        aria-label={`Voice call ${peerName}`}
      >
        <Icon name="phone" />
        {compact ? null : 'Voice'}
      </button>
      <button
        className={compact ? 'icon-btn' : 'btn btn-ghost btn-sm'}
        onClick={() => startCall(conversationId, 'video', peerName)}
        title={`Video call ${peerName}`}
        aria-label={`Video call ${peerName}`}
        disabled={user.privacy?.allowCalls === false}
      >
        <Icon name="video" />
        {compact ? null : 'Video'}
      </button>
    </div>
  );
}
