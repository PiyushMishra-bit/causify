/* -------------------------------------------------------
 * JoinSessionModal.jsx — Direct Link-Based Session Join Modal
 *
 * Automatically displays when a user opens an invite link
 * (e.g., https://domain.com/?join=<sessionId>).
 * Requests user name, sends a knock to the host, displays
 * the waiting room, and automatically admits the user once
 * approved by the host.
 * ------------------------------------------------------- */

import React, { useState, useEffect, useRef } from 'react';
import useEditorStore from '../../store/useEditorStore';
import { knockSession, getAdmissionStatus, cancelKnock, joinSession } from '../../services/api';
import { parseJoinCode, setOrigin, resetOrigin, getOrigin, setSessionToken, buildJoinCode } from '../../services/backendHost';
import { resolveSession } from '../../services/rendezvous';
import { connectWebSocket } from '../../services/socket';
import { buildCollabCallbacks } from '../../services/collabCallbacks';

const JoinSessionModal = ({ targetCode, onClose }) => {
  const [username, setUsername] = useState(() => {
    try {
      return localStorage.getItem('cognify-last-username') || localStorage.getItem('causify-last-username') || '';
    } catch {
      return '';
    }
  });

  // 'prompt' | 'knocking' | 'waiting' | 'denied' | 'expired' | 'error'
  const [stage, setStage] = useState('prompt');
  const [errorMsg, setErrorMsg] = useState('');
  const [waitingInfo, setWaitingInfo] = useState(null); // { sessionId, requestId, since }
  const [elapsed, setElapsed] = useState(0);

  const admittingRef = useRef(false);
  const pollTimerRef = useRef(null);

  // Focus name input on mount
  const inputRef = useRef(null);
  useEffect(() => {
    if (stage === 'prompt' && inputRef.current) {
      inputRef.current.focus();
    }
  }, [stage]);

  // Elapsed timer while waiting
  useEffect(() => {
    if (stage !== 'waiting' || !waitingInfo?.since) return;
    const interval = setInterval(() => {
      setElapsed(Math.max(0, Math.floor((Date.now() - waitingInfo.since) / 1000)));
    }, 1000);
    return () => clearInterval(interval);
  }, [stage, waitingInfo]);

  // Polling loop for admission decision
  useEffect(() => {
    if (stage !== 'waiting' || !waitingInfo) return;

    let cancelled = false;

    const checkAdmission = async () => {
      if (admittingRef.current || cancelled) return;

      try {
        const { status } = await getAdmissionStatus(waitingInfo.sessionId, waitingInfo.requestId);
        if (cancelled || admittingRef.current) return;

        if (status === 'admitted') {
          admittingRef.current = true;
          await handleCompleteJoin(waitingInfo.sessionId, waitingInfo.requestId);
        } else if (status === 'denied') {
          setStage('denied');
          resetOrigin();
        } else if (status === 'expired') {
          setStage('expired');
          resetOrigin();
        }
      } catch (err) {
        // Keep waiting; host might be momentarily busy
      }
    };

    checkAdmission();
    pollTimerRef.current = setInterval(checkAdmission, 1500);

    return () => {
      cancelled = true;
      clearInterval(pollTimerRef.current);
    };
  }, [stage, waitingInfo]);

  const handleAskToJoin = async (e) => {
    if (e) e.preventDefault();
    const cleanUser = username.trim() || 'Collaborator';
    setErrorMsg('');
    setStage('knocking');

    try {
      try {
        localStorage.setItem('cognify-last-username', cleanUser);
        localStorage.setItem('causify-last-username', cleanUser);
      } catch {}

      const { sessionId: parsedId, origin: parsedOrigin } = parseJoinCode(targetCode);
      if (!parsedId) {
        throw new Error('Invalid invite link or session ID.');
      }

      const { url: publishedOrigin } = await resolveSession(parsedId);
      if (publishedOrigin) setOrigin(publishedOrigin);
      else if (parsedOrigin) setOrigin(parsedOrigin);
      else resetOrigin();

      const knock = await knockSession(parsedId, '', cleanUser);

      // If room was empty or auto-admitted
      if (knock.status === 'admitted') {
        admittingRef.current = true;
        await handleCompleteJoin(parsedId, knock.requestId);
        return;
      }

      setWaitingInfo({ sessionId: parsedId, requestId: knock.requestId, since: Date.now() });
      setStage('waiting');
    } catch (err) {
      resetOrigin();
      setStage('error');
      setErrorMsg(err.response?.data?.message || err.message || 'Failed to send join request');
    }
  };

  const handleCompleteJoin = async (sessionId, requestId) => {
    try {
      const cleanUser = username.trim() || 'Collaborator';
      const session = await joinSession(sessionId, '', cleanUser, requestId);

      const store = useEditorStore.getState();
      setSessionToken(session.token);
      store.setSession(session.id, session.name);
      store.setCurrentUser(session.user);
      store.setUserRole('collaborator');
      store.setJoinCode(buildJoinCode(session.id, getOrigin()));
      store.setProject(session.files || []);
      store.setReauthNeeded(false);

      // Connect collaborative socket
      connectWebSocket(session.id, session.user, buildCollabCallbacks({
        sessionId: session.id,
        onConnected: () => {
          store.loadSessionHistory(session.id);
        },
      }));

      // Remove join param from URL
      try {
        const url = new URL(window.location.href);
        url.searchParams.delete('join');
        url.searchParams.delete('session');
        window.history.replaceState({}, document.title, url.pathname + (url.search || ''));
      } catch {}

      if (onClose) onClose();
    } catch (err) {
      resetOrigin();
      setStage('error');
      setErrorMsg(err.response?.data?.message || err.message || 'Failed to complete session join');
    } finally {
      admittingRef.current = false;
    }
  };

  const handleCancel = async () => {
    if (waitingInfo) {
      try {
        await cancelKnock(waitingInfo.sessionId, waitingInfo.requestId);
      } catch {}
    }
    resetOrigin();
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('join');
      url.searchParams.delete('session');
      window.history.replaceState({}, document.title, url.pathname + (url.search || ''));
    } catch {}
    if (onClose) onClose();
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 25000,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'rgba(0, 0, 0, 0.82)',
        backdropFilter: 'blur(8px)',
        WebkitBackdropFilter: 'blur(8px)',
        padding: '20px',
        animation: 'fadeIn 0.2s ease-out',
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && stage === 'prompt') handleCancel();
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: '460px',
          background: '#0E1015',
          border: '1px solid rgba(255, 255, 255, 0.16)',
          borderRadius: '8px',
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.95), 0 0 32px rgba(255, 255, 255, 0.05)',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '16px 20px',
            borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
            background: 'rgba(255, 255, 255, 0.02)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: '28px',
                height: '28px',
                borderRadius: '6px',
                background: 'rgba(255, 255, 255, 0.08)',
                color: '#FFFFFF',
                fontSize: '0.85rem',
              }}
            >
              🔗
            </span>
            <div>
              <div
                style={{
                  fontFamily: 'var(--font-header)',
                  fontSize: '0.82rem',
                  fontWeight: 800,
                  color: '#FFFFFF',
                  letterSpacing: '0.04em',
                  textTransform: 'uppercase',
                }}
              >
                Join Collaborative Session
              </div>
              <div
                style={{
                  fontFamily: 'var(--font-body)',
                  fontSize: '0.62rem',
                  color: 'var(--t4)',
                  marginTop: '1px',
                }}
              >
                Direct invite link received
              </div>
            </div>
          </div>

          <button
            onClick={handleCancel}
            title="Close"
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--t4)',
              cursor: 'pointer',
              fontSize: '1rem',
              padding: '4px 6px',
              borderRadius: '4px',
            }}
            onMouseEnter={(e) => { e.currentTarget.style.color = '#FFFFFF'; }}
            onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--t4)'; }}
          >
            ✕
          </button>
        </div>

        {/* Content Body */}
        <div style={{ padding: '22px 20px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {/* Stage 1: Prompt for name */}
          {stage === 'prompt' && (
            <form onSubmit={handleAskToJoin} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div style={{ fontFamily: 'var(--font-body)', fontSize: '0.74rem', color: 'var(--t2)', lineHeight: 1.5 }}>
                You have been invited to collaborate in real-time. Enter your name below to request access from the host.
              </div>

              <div>
                <label
                  style={{
                    display: 'block',
                    fontFamily: 'var(--font-header)',
                    fontSize: '0.62rem',
                    fontWeight: 700,
                    letterSpacing: '0.08em',
                    textTransform: 'uppercase',
                    color: 'var(--t3)',
                    marginBottom: '6px',
                  }}
                >
                  Your Display Name
                </label>
                <input
                  ref={inputRef}
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="e.g. Alice"
                  required
                  style={{
                    width: '100%',
                    boxSizing: 'border-box',
                    padding: '9px 12px',
                    background: '#141720',
                    border: '1px solid rgba(255, 255, 255, 0.14)',
                    borderRadius: '5px',
                    color: '#FFFFFF',
                    fontFamily: 'var(--font-body)',
                    fontSize: '0.8rem',
                    outline: 'none',
                    transition: 'border-color 0.15s ease',
                  }}
                  onFocus={(e) => { e.currentTarget.style.borderColor = '#FFFFFF'; }}
                  onBlur={(e) => { e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.14)'; }}
                />
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '10px', marginTop: '6px' }}>
                <button
                  type="button"
                  onClick={handleCancel}
                  style={{
                    padding: '8px 14px',
                    background: 'transparent',
                    border: '1px solid rgba(255, 255, 255, 0.14)',
                    borderRadius: '4px',
                    color: 'var(--t3)',
                    fontFamily: 'var(--font-header)',
                    fontSize: '0.62rem',
                    fontWeight: 700,
                    letterSpacing: '0.08em',
                    textTransform: 'uppercase',
                    cursor: 'pointer',
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  style={{
                    padding: '8px 18px',
                    background: '#FFFFFF',
                    border: '1px solid #FFFFFF',
                    borderRadius: '4px',
                    color: '#000000',
                    fontFamily: 'var(--font-header)',
                    fontSize: '0.64rem',
                    fontWeight: 800,
                    letterSpacing: '0.08em',
                    textTransform: 'uppercase',
                    cursor: 'pointer',
                    boxShadow: '0 0 16px rgba(255, 255, 255, 0.2)',
                  }}
                >
                  Request to Join
                </button>
              </div>
            </form>
          )}

          {/* Stage 2: Knocking / In Flight */}
          {stage === 'knocking' && (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px', padding: '16px 0' }}>
              <div
                style={{
                  width: '24px',
                  height: '24px',
                  border: '2px solid rgba(255, 255, 255, 0.15)',
                  borderTopColor: '#FFFFFF',
                  borderRadius: '50%',
                  animation: 'spin 0.8s linear infinite',
                }}
              />
              <div style={{ fontFamily: 'var(--font-header)', fontSize: '0.78rem', color: '#FFFFFF', fontWeight: 700 }}>
                Sending join request to host…
              </div>
            </div>
          )}

          {/* Stage 3: Waiting in Lobby */}
          {stage === 'waiting' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', padding: '8px 0' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                <div
                  style={{
                    width: '20px',
                    height: '20px',
                    border: '2px solid rgba(74, 222, 128, 0.25)',
                    borderTopColor: '#4ADE80',
                    borderRadius: '50%',
                    animation: 'spin 0.8s linear infinite',
                    flexShrink: 0,
                  }}
                />
                <div>
                  <div style={{ fontFamily: 'var(--font-header)', fontSize: '0.84rem', fontWeight: 800, color: '#FFFFFF' }}>
                    Waiting for Host Approval
                  </div>
                  <div style={{ fontFamily: 'var(--font-number)', fontSize: '0.62rem', color: 'var(--mint, #4ADE80)', marginTop: '2px' }}>
                    Waiting time: {elapsed}s
                  </div>
                </div>
              </div>

              <div
                style={{
                  fontFamily: 'var(--font-body)',
                  fontSize: '0.68rem',
                  color: 'var(--t3)',
                  lineHeight: 1.6,
                  background: 'rgba(255, 255, 255, 0.03)',
                  border: '1px dashed rgba(255, 255, 255, 0.15)',
                  padding: '12px 14px',
                  borderRadius: '6px',
                }}
              >
                You requested to join as <strong style={{ color: '#FFF' }}>{username || 'Collaborator'}</strong>.
                The host has been notified in real time and can allow you into the session.
                You will enter automatically once allowed.
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '6px' }}>
                <button
                  type="button"
                  onClick={handleCancel}
                  style={{
                    padding: '8px 16px',
                    background: 'transparent',
                    border: '1px solid rgba(255, 255, 255, 0.14)',
                    borderRadius: '4px',
                    color: 'var(--t3)',
                    fontFamily: 'var(--font-header)',
                    fontSize: '0.62rem',
                    fontWeight: 700,
                    letterSpacing: '0.08em',
                    textTransform: 'uppercase',
                    cursor: 'pointer',
                  }}
                >
                  Cancel Request
                </button>
              </div>
            </div>
          )}

          {/* Stage 4: Host Denied */}
          {stage === 'denied' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', padding: '6px 0' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: 'var(--crimson)' }}>
                <span style={{ fontSize: '1.1rem' }}>⛔</span>
                <span style={{ fontFamily: 'var(--font-header)', fontSize: '0.82rem', fontWeight: 800 }}>
                  Request Denied
                </span>
              </div>
              <div style={{ fontFamily: 'var(--font-body)', fontSize: '0.72rem', color: 'var(--t3)', lineHeight: 1.5 }}>
                The host did not allow you to join this session. If you think this was a mistake, you can try asking again.
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '6px' }}>
                <button
                  onClick={handleCancel}
                  style={{
                    padding: '8px 14px',
                    background: 'transparent',
                    border: '1px solid rgba(255, 255, 255, 0.14)',
                    borderRadius: '4px',
                    color: 'var(--t3)',
                    fontFamily: 'var(--font-header)',
                    fontSize: '0.62rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  Close
                </button>
                <button
                  onClick={() => setStage('prompt')}
                  style={{
                    padding: '8px 16px',
                    background: '#FFFFFF',
                    border: '1px solid #FFFFFF',
                    borderRadius: '4px',
                    color: '#000000',
                    fontFamily: 'var(--font-header)',
                    fontSize: '0.62rem',
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  Try Again
                </button>
              </div>
            </div>
          )}

          {/* Stage 5: Request Expired */}
          {stage === 'expired' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', padding: '6px 0' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: 'var(--amber, #FBBF24)' }}>
                <span style={{ fontSize: '1.1rem' }}>⏱</span>
                <span style={{ fontFamily: 'var(--font-header)', fontSize: '0.82rem', fontWeight: 800 }}>
                  Request Expired
                </span>
              </div>
              <div style={{ fontFamily: 'var(--font-body)', fontSize: '0.72rem', color: 'var(--t3)', lineHeight: 1.5 }}>
                The host did not respond in time. Please check with the host and try again.
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '6px' }}>
                <button
                  onClick={handleCancel}
                  style={{
                    padding: '8px 14px',
                    background: 'transparent',
                    border: '1px solid rgba(255, 255, 255, 0.14)',
                    borderRadius: '4px',
                    color: 'var(--t3)',
                    fontFamily: 'var(--font-header)',
                    fontSize: '0.62rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  Close
                </button>
                <button
                  onClick={() => setStage('prompt')}
                  style={{
                    padding: '8px 16px',
                    background: '#FFFFFF',
                    border: '1px solid #FFFFFF',
                    borderRadius: '4px',
                    color: '#000000',
                    fontFamily: 'var(--font-header)',
                    fontSize: '0.62rem',
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  Try Again
                </button>
              </div>
            </div>
          )}

          {/* Stage 6: Error */}
          {stage === 'error' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', padding: '6px 0' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: 'var(--crimson)' }}>
                <span style={{ fontSize: '1.1rem' }}>⚠</span>
                <span style={{ fontFamily: 'var(--font-header)', fontSize: '0.82rem', fontWeight: 800 }}>
                  Unable to Join
                </span>
              </div>
              <div style={{ fontFamily: 'var(--font-body)', fontSize: '0.72rem', color: 'var(--crimson)', lineHeight: 1.5 }}>
                {errorMsg || 'An error occurred while connecting to the session.'}
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '6px' }}>
                <button
                  onClick={handleCancel}
                  style={{
                    padding: '8px 14px',
                    background: 'transparent',
                    border: '1px solid rgba(255, 255, 255, 0.14)',
                    borderRadius: '4px',
                    color: 'var(--t3)',
                    fontFamily: 'var(--font-header)',
                    fontSize: '0.62rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  Close
                </button>
                <button
                  onClick={() => setStage('prompt')}
                  style={{
                    padding: '8px 16px',
                    background: '#FFFFFF',
                    border: '1px solid #FFFFFF',
                    borderRadius: '4px',
                    color: '#000000',
                    fontFamily: 'var(--font-header)',
                    fontSize: '0.62rem',
                    fontWeight: 800,
                    cursor: 'pointer',
                  }}
                >
                  Try Again
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default JoinSessionModal;
