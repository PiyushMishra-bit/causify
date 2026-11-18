/* -------------------------------------------------------
 * BackendConnectCard.jsx — Connect live backend URL
 * ------------------------------------------------------- */

import React, { useState } from 'react';
import { setOrigin, getOrigin, DEFAULT_ORIGIN } from '../../services/backendHost';

const BackendConnectCard = () => {
  const currentOrigin = getOrigin();
  const [url, setUrl] = useState(currentOrigin && currentOrigin !== DEFAULT_ORIGIN ? currentOrigin : '');
  const [status, setStatus] = useState('idle');
  const [msg, setMsg] = useState('');

  const handleConnect = async (e) => {
    e.preventDefault();
    if (!url.trim()) return;
    setStatus('testing');
    setMsg('Saving backend configuration...');

    const cleanUrl = url.trim().replace(/\/+$/, '');
    setOrigin(cleanUrl);
    setStatus('connected');
    setMsg('✓ Connected to backend! Refreshing workspace in 1s...');
    setTimeout(() => {
      window.location.reload();
    }, 1000);
  };

  const handleReset = () => {
    localStorage.removeItem('causify.backendOrigin');
    window.location.reload();
  };

  return (
    <div style={{
      margin: '12px',
      padding: '14px 16px',
      background: 'rgba(255, 255, 255, 0.04)',
      border: '1px solid rgba(0, 162, 255, 0.3)',
      borderRadius: '6px',
      boxShadow: '0 4px 12px rgba(0,0,0,0.3)'
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
        <span style={{ fontSize: '1rem' }}>⚡</span>
        <span style={{ fontWeight: 700, fontSize: '0.8rem', color: '#fff', letterSpacing: '0.04em', textTransform: 'uppercase' }}>
          Connect Backend Server
        </span>
      </div>

      <p style={{ fontSize: '0.74rem', color: 'var(--t3, #a0a0a0)', marginBottom: '12px', lineHeight: 1.45 }}>
        C++, Java, and Python execution require the Spring Boot backend server.
        If you deployed your backend on <strong>Render</strong>, paste its URL below to connect instantly:
      </p>

      <form onSubmit={handleConnect} style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
        <input
          type="text"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://causify-backend.onrender.com"
          style={{
            flex: '1 1 240px',
            background: 'var(--s1, #0f0f12)',
            border: '1px solid var(--line, #333)',
            color: '#fff',
            padding: '7px 10px',
            fontSize: '0.78rem',
            fontFamily: 'monospace',
            borderRadius: '4px',
            outline: 'none'
          }}
        />
        <button
          type="submit"
          disabled={status === 'testing'}
          style={{
            background: '#00A2FF',
            color: '#000',
            border: 'none',
            borderRadius: '4px',
            fontWeight: 700,
            fontSize: '0.72rem',
            padding: '0 16px',
            height: '32px',
            cursor: 'pointer',
            letterSpacing: '0.04em',
            textTransform: 'uppercase'
          }}
        >
          {status === 'testing' ? 'Connecting…' : 'Connect'}
        </button>

        {currentOrigin && currentOrigin !== DEFAULT_ORIGIN && (
          <button
            type="button"
            onClick={handleReset}
            style={{
              background: 'transparent',
              color: 'var(--t3, #888)',
              border: '1px solid var(--line, #333)',
              borderRadius: '4px',
              fontSize: '0.72rem',
              padding: '0 10px',
              height: '32px',
              cursor: 'pointer'
            }}
          >
            Reset
          </button>
        )}
      </form>

      {msg && (
        <div style={{ marginTop: '8px', fontSize: '0.72rem', color: '#10B981', fontWeight: 600 }}>
          {msg}
        </div>
      )}
    </div>
  );
};

export default BackendConnectCard;
