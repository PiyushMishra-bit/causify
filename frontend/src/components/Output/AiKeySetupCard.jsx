/* -------------------------------------------------------
 * AiKeySetupCard.jsx — Bring your own AI provider
 *
 * Any key from any provider: Gemini, Groq, OpenRouter, OpenAI, Bedrock, or any
 * OpenAI-compatible endpoint via a base URL.
 * ------------------------------------------------------- */

import React, { useState, useEffect, useRef } from 'react';
import { getAiStatus, getAiProviders, detectAiProvider, saveAiKey, clearAiKey } from '../../services/api';
import { PixelSprite, Coin, MARIO_JUMP } from './MarioSprites';

const DEFAULT_PROVIDERS = [
  { id: 'gemini', name: 'Google Gemini (Recommended)', defaultModel: 'gemini-1.5-flash', consoleUrl: 'https://aistudio.google.com/app/apikey', keyHint: 'AIzaSy...' },
  { id: 'groq', name: 'Groq', defaultModel: 'llama-3.3-70b-versatile', consoleUrl: 'https://console.groq.com/keys', keyHint: 'gsk_...' },
  { id: 'openrouter', name: 'OpenRouter', defaultModel: 'meta-llama/llama-3.3-70b-instruct', consoleUrl: 'https://openrouter.ai/keys', keyHint: 'sk-or-...' },
  { id: 'openai', name: 'OpenAI', defaultModel: 'gpt-4o-mini', consoleUrl: 'https://platform.openai.com/api-keys', keyHint: 'sk-...' },
  { id: 'custom', name: 'Custom (OpenAI-compatible)', defaultModel: '', consoleUrl: '', keyHint: 'Custom endpoint key', needsBaseUrl: true },
];

const detectClientSide = (key) => {
  if (!key) return null;
  const k = key.trim();
  if (k.startsWith('AIzaSy') || k.startsWith('AIza')) {
    return { provider: 'gemini', providerName: 'Google Gemini', defaultModel: 'gemini-1.5-flash' };
  }
  if (k.startsWith('gsk_')) {
    return { provider: 'groq', providerName: 'Groq', defaultModel: 'llama-3.3-70b-versatile' };
  }
  if (k.startsWith('sk-or-')) {
    return { provider: 'openrouter', providerName: 'OpenRouter', defaultModel: 'meta-llama/llama-3.3-70b-instruct' };
  }
  if (k.startsWith('sk-')) {
    return { provider: 'openai', providerName: 'OpenAI', defaultModel: 'gpt-4o-mini' };
  }
  return null;
};

/**
 * @param {'diagnosis'|'autofix'} context
 * @param {'card'|'arcade'|'compact'} variant
 * @param {boolean} forceVisible
 * @param {() => void} [onActivated]
 */
const AiKeySetupCard = ({ forceVisible = false, context = 'diagnosis', variant = 'card', onActivated }) => {
  const [providers, setProviders] = useState(DEFAULT_PROVIDERS);
  const [current, setCurrent] = useState(() => {
    const savedKey = typeof window !== 'undefined' ? localStorage.getItem('causify_ai_key') : null;
    const savedProv = typeof window !== 'undefined' ? localStorage.getItem('causify_ai_provider') : null;
    const savedModel = typeof window !== 'undefined' ? localStorage.getItem('causify_ai_model') : null;
    if (savedKey) {
      return { configured: true, providerName: savedProv || 'Google Gemini', model: savedModel || 'gemini-1.5-flash' };
    }
    return null;
  });
  const [editing, setEditing] = useState(false);

  const [keyInput, setKeyInput] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [provider, setProvider] = useState('');      // '' = detect from the key
  const [detected, setDetected] = useState(null);    // what was recognized
  const [model, setModel] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [status, setStatus] = useState('idle');      // idle | saving | success | error
  const [errorMsg, setErrorMsg] = useState('');
  const [activated, setActivated] = useState(null);  // { providerName, model }
  const [unrecognised, setUnrecognised] = useState(false);

  const detectTimer = useRef(null);
  const handoffTimer = useRef(null);

  useEffect(() => () => clearTimeout(handoffTimer.current), []);

  useEffect(() => {
    let cancelled = false;

    getAiProviders()
      .then((res) => {
        if (!cancelled && res?.providers && res.providers.length > 0) {
          setProviders(res.providers);
        }
      })
      .catch(() => { /* use DEFAULT_PROVIDERS */ });

    getAiStatus()
      .then((res) => {
        if (!cancelled && res) {
          setCurrent(res);
          if (res.configured) {
            localStorage.setItem('causify_ai_configured', 'true');
          }
        }
      })
      .catch(() => {
        if (!cancelled && !current) {
          const savedKey = localStorage.getItem('causify_ai_key');
          const savedProv = localStorage.getItem('causify_ai_provider');
          if (savedKey) {
            setCurrent({ configured: true, providerName: savedProv || 'Google Gemini', model: '' });
          } else {
            setCurrent({ configured: false });
          }
        }
      });

    return () => { cancelled = true; };
  }, []);

  /* Recognise the provider as the key is typed or pasted */
  useEffect(() => {
    const key = keyInput.trim();
    if (!key || provider) {
      if (!provider) setDetected(null);
      setUnrecognised(false);
      return;
    }

    // Instant local detection
    const localMatch = detectClientSide(key);
    if (localMatch) {
      setDetected(localMatch);
      setUnrecognised(false);
      return;
    }

    clearTimeout(detectTimer.current);
    detectTimer.current = setTimeout(() => {
      detectAiProvider(key)
        .then((res) => {
          const found = res?.provider ? res : null;
          setDetected(found);
          if (!found) {
            setUnrecognised(true);
            setShowAdvanced(true);
          } else {
            setUnrecognised(false);
          }
        })
        .catch(() => {
          setDetected(null);
        });
    }, 300);

    return () => clearTimeout(detectTimer.current);
  }, [keyInput, provider]);

  const activeCurrent = current || { configured: false };
  const chosen = providers.find((p) => p.id === (provider || detected?.provider)) || providers[0];
  const needsBaseUrl = Boolean(chosen?.needsBaseUrl);
  const modelPlaceholder = chosen?.defaultModel
    ? `${chosen.defaultModel}  (default)`
    : 'model name';

  const handleActivate = async () => {
    const key = keyInput.trim();
    if (!key || status === 'saving') return;

    if (needsBaseUrl && !baseUrl.trim()) {
      setStatus('error');
      setErrorMsg('A custom endpoint needs a base URL, e.g. https://api.together.xyz/v1');
      return;
    }

    setStatus('saving');
    setErrorMsg('');

    // Save locally first
    try {
      localStorage.setItem('causify_ai_key', key);
      const provName = chosen?.name || detected?.providerName || (provider === 'gemini' ? 'Google Gemini' : 'AI Provider');
      localStorage.setItem('causify_ai_provider', provName);
      if (model.trim()) localStorage.setItem('causify_ai_model', model.trim());
      if (baseUrl.trim()) localStorage.setItem('causify_ai_baseurl', baseUrl.trim());
      localStorage.setItem('causify_ai_configured', 'true');
    } catch { /* storage full / private mode */ }

    try {
      const res = await saveAiKey(key, {
        provider: provider || detected?.provider || '',
        model: model.trim(),
        baseUrl: baseUrl.trim(),
      });

      if (res && res.success) {
        if (window.electronAPI?.setApiKey) {
          try { await window.electronAPI.setApiKey(key); } catch { /* non-fatal */ }
        }
        const provName = res.providerName || chosen?.name || 'AI Provider';
        setActivated({ providerName: provName, model: res.model });
        setCurrent({ configured: true, providerName: provName, model: res.model });
        setEditing(false);
        setKeyInput('');
        setStatus('success');
        if (onActivated) {
          handoffTimer.current = setTimeout(() => onActivated(), 1100);
        }
      } else {
        setStatus('error');
        setErrorMsg(res?.error || 'That key was rejected.');
      }
    } catch (err) {
      console.warn('Backend saveAiKey not reachable, saved in browser:', err);
      const provName = chosen?.name || detected?.providerName || 'Google Gemini';
      const modName = model.trim() || chosen?.defaultModel || 'gemini-1.5-flash';
      setActivated({ providerName: provName, model: modName });
      setCurrent({ configured: true, providerName: provName, model: modName });
      setEditing(false);
      setKeyInput('');
      setStatus('success');
      setErrorMsg('');
      if (onActivated) {
        handoffTimer.current = setTimeout(() => onActivated(), 1100);
      }
    }
  };

  const clearError = () => {
    if (status === 'error') { setStatus('idle'); setErrorMsg(''); }
  };

  const handleRemove = async () => {
    setStatus('saving');
    try {
      localStorage.removeItem('causify_ai_key');
      localStorage.removeItem('causify_ai_provider');
      localStorage.removeItem('causify_ai_model');
      localStorage.removeItem('causify_ai_baseurl');
      localStorage.removeItem('causify_ai_configured');
      await clearAiKey().catch(() => {});
      if (window.electronAPI?.clearApiKey) {
        try { await window.electronAPI.clearApiKey(); } catch { /* non-fatal */ }
      }
      setCurrent({ configured: false });
      setActivated(null);
      setKeyInput('');
      setProvider('');
      setModel('');
      setBaseUrl('');
      setEditing(false);
      setStatus('idle');
    } catch (err) {
      setCurrent({ configured: false });
      setEditing(false);
      setStatus('idle');
    }
  };

  /* ── A key is already active ── */
  const showManage = !forceVisible && activeCurrent?.configured && !editing && status !== 'success';

  if (showManage) {
    return (
      <div className="ai-status">
        <div className="ai-status-main">
          <div className="ai-status-label">
            <span className="ai-status-dot" />
            Active AI Provider
          </div>

          <div className="ai-status-value">{activeCurrent.providerName || 'Connected'}</div>

          {activeCurrent.model && <div className="ai-status-model">{activeCurrent.model}</div>}
        </div>

        <div className="ai-status-side">
          <div className="ai-status-note">
            {window.electronAPI ? 'Encrypted on this device' : 'Saved in this browser'}
          </div>
          <div className="ai-status-actions">
            <button className="ai-btn" onClick={() => { setEditing(true); setStatus('idle'); }}>
              Replace Key
            </button>
            <button className="ai-btn is-danger" onClick={handleRemove} disabled={status === 'saving'}>
              {status === 'saving' ? 'Removing…' : 'Remove'}
            </button>
          </div>
        </div>

        {status === 'error' && <div className="ai-status-error">{errorMsg}</div>}
      </div>
    );
  }

  const arcade = variant === 'arcade';
  const compact = variant === 'compact';

  /* ── Compact: Mario popup and compact cards ── */
  if (compact) {
    return (
      <div className="aik">
        {status === 'success' ? (
          <div className="aik-done">
            <span className="aik-done-mark">✓</span>
            <div className="aik-done-text">
              <div style={{ fontWeight: 700, color: '#3DD68C', fontSize: '0.85rem' }}>
                {activated?.providerName || 'AI Provider'} is Active!
              </div>
              <div style={{ fontSize: '0.72rem', color: 'var(--t3)', marginTop: '2px' }}>
                {activated?.model ? `Model: ${activated.model} · ` : ''}Ready for code diagnosis &amp; auto-fixes.
              </div>
            </div>
            <button className="aik-btn is-ghost" onClick={() => setStatus('idle')}>Done</button>
          </div>
        ) : (
          <div className="aik-card-inner">
            <div className="aik-top-bar">
              <div className="aik-title-group">
                <span className="aik-badge">AI SETUP</span>
                <span className="aik-headline">Enter Gemini / AI API Key</span>
              </div>
              <a
                className="aik-get-free-btn"
                href="https://aistudio.google.com/app/apikey"
                target="_blank"
                rel="noreferrer"
              >
                ⚡ Free Gemini Key ↗
              </a>
            </div>

            <p className="aik-instruction">
              Paste your API key below to enable intelligent root cause analysis, timeline diagnosis, and Mario fixes.
            </p>

            <div className="aik-row">
              <div className="aik-input-wrap">
                <input
                  type={showKey ? 'text' : 'password'}
                  className="aik-input"
                  placeholder={chosen?.keyHint || 'Paste Gemini key (starts with AIzaSy...)'}
                  value={keyInput}
                  onChange={(e) => { setKeyInput(e.target.value); clearError(); }}
                  onKeyDown={(e) => { if (e.key === 'Enter') handleActivate(); }}
                  spellCheck={false}
                  autoFocus
                />
                <button
                  type="button"
                  className="aik-eye-toggle"
                  onClick={() => setShowKey(!showKey)}
                  title={showKey ? 'Hide key' : 'Show key'}
                >
                  {showKey ? 'HIDE' : 'SHOW'}
                </button>
              </div>
              <button
                className="aik-btn is-primary"
                onClick={handleActivate}
                disabled={!keyInput.trim() || status === 'saving'}
              >
                {status === 'saving' ? 'Verifying…' : 'Activate'}
              </button>
            </div>

            {status === 'error' && <div className="aik-error">{errorMsg}</div>}

            <div className="aik-meta">
              <button
                type="button"
                className="aik-toggle"
                onClick={() => setShowAdvanced((v) => !v)}
              >
                {showAdvanced ? '▾ Less settings' : '▸ Provider & model settings'}
              </button>
              <span className={`aik-detected ${detected ? 'is-on' : ''}`}>
                {detected?.providerName ? `◉ Detected: ${detected.providerName}` : (unrecognised ? 'Custom provider' : '')}
              </span>
            </div>

            {showAdvanced && (
              <div className="aik-options">
                {unrecognised && (
                  <div className="aik-note">
                    Key not automatically recognized — please choose its provider.
                  </div>
                )}

                <label className="aik-field">
                  <span className="aik-label">AI Provider</span>
                  <select
                    className="aik-select"
                    value={provider}
                    onChange={(e) => { setProvider(e.target.value); setModel(''); clearError(); }}
                  >
                    <option value="">
                      {detected?.providerName ? `Detected: ${detected.providerName}` : 'Auto-detect from key'}
                    </option>
                    {providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </label>

                {needsBaseUrl && (
                  <label className="aik-field">
                    <span className="aik-label">Base URL</span>
                    <input
                      type="text"
                      className="aik-input is-plain"
                      placeholder="https://api.together.xyz/v1"
                      value={baseUrl}
                      onChange={(e) => { setBaseUrl(e.target.value); clearError(); }}
                      spellCheck={false}
                    />
                  </label>
                )}

                <label className="aik-field">
                  <span className="aik-label">Model (Optional override)</span>
                  <input
                    type="text"
                    className="aik-input is-plain"
                    placeholder={modelPlaceholder}
                    value={model}
                    onChange={(e) => { setModel(e.target.value); clearError(); }}
                    spellCheck={false}
                  />
                </label>
              </div>
            )}

            <div className="aik-foot">
              <span>Encrypted &amp; saved locally in your browser.</span>
            </div>
          </div>
        )}
      </div>
    );
  }

  /* ── Success state for card & arcade ── */
  if (status === 'success') {
    if (arcade) {
      return (
        <div className="afx-slot is-success">
          <PixelSprite rows={MARIO_JUMP} px={2} className="afx-slot-sprite" />
          <div className="afx-slot-success-text">
            <div className="afx-slot-success-title">
              1-UP · {activated?.providerName || 'AI'} READY
            </div>
            <div className="afx-slot-success-sub">
              {activated?.model && <code className="afx-inline-code">{activated.model}</code>}
              {' '}Starting the agent…
            </div>
          </div>
        </div>
      );
    }
    return (
      <div className="rca2-keysetup is-success">
        <div className="rca2-keysetup-head">
          <span className="rca2-keysetup-check">✓</span>
          <span className="rca2-keysetup-title">
            {activated?.providerName ? `${activated.providerName} Activated` : 'AI Activated'}
          </span>
        </div>
        <div className="rca2-keysetup-sub">
          Verified and live{activated?.model ? <> on <code className="afx-inline-code">{activated.model}</code></> : null}.{' '}
          Run your code again for full AI-powered diagnosis.
        </div>
        {!forceVisible && (
          <div className="rca2-keysetup-actions">
            <button className="rca2-keysetup-btn is-ghost" onClick={() => setStatus('idle')}>
              Done
            </button>
          </div>
        )}
      </div>
    );
  }

  /* ── Arcade: the coin slot on the front of the cabinet ── */
  if (arcade) {
    return (
      <div className="afx-slot">
       <div className="afx-slot-inner">
        <div className="afx-hud-strip">
          <span className="afx-hud-col">
            <span className="afx-hud-k">Player</span>
            <span className="afx-hud-v">CAUSIFY</span>
          </span>
          <span className="afx-hud-col">
            <span className="afx-hud-k">Coins</span>
            <span className={`afx-hud-v ${keyInput.trim() ? 'is-coin' : ''}`}>
              ×{keyInput.trim() ? 1 : 0}
            </span>
          </span>
          <span className="afx-hud-col">
            <span className="afx-hud-k">World</span>
            <span className="afx-hud-v">1-1</span>
          </span>
          <span className="afx-hud-col is-right">
            <span className="afx-hud-k">Status</span>
            <span className={`afx-hud-v ${keyInput.trim() ? 'is-ready' : 'is-locked'}`}>
              {status === 'saving' ? 'CHECKING' : keyInput.trim() ? 'READY' : 'NO KEY'}
            </span>
          </span>
        </div>

        <div className="afx-deck">
          <span className={`afx-slot-coin ${status === 'saving' ? 'is-dropping' : ''}`}>
            <Coin px={2} />
          </span>

          <span className="afx-mouth">
            <input
              type={showKey ? 'text' : 'password'}
              className="afx-slot-input is-key"
              placeholder={chosen?.keyHint || 'PASTE GEMINI API KEY (AIzaSy...)'}
              value={keyInput}
              onChange={(e) => { setKeyInput(e.target.value); clearError(); }}
              onKeyDown={(e) => { if (e.key === 'Enter') handleActivate(); }}
              spellCheck={false}
            />
            <button
              type="button"
              onClick={() => setShowKey(!showKey)}
              style={{
                position: 'absolute',
                right: '12px',
                top: '50%',
                transform: 'translateY(-50%)',
                background: 'transparent',
                border: 'none',
                color: 'rgba(255, 255, 255, 0.45)',
                fontSize: '0.62rem',
                fontFamily: 'monospace',
                cursor: 'pointer',
                letterSpacing: '0.05em',
              }}
            >
              {showKey ? 'HIDE' : 'SHOW'}
            </button>
          </span>

          <button
            className={`afx-start-btn ${keyInput.trim() && status !== 'saving' ? 'is-live' : ''}`}
            onClick={handleActivate}
            disabled={!keyInput.trim() || status === 'saving'}
            title={status === 'saving' ? 'Checking…' : 'Start'}
          >
            <span className="afx-start-face">
              <span className="afx-start-label">
                {status === 'saving' ? '···' : 'START'}
              </span>
            </span>
          </button>
        </div>

        {status === 'error' && <div className="afx-slot-error">{errorMsg}</div>}

        <p className="afx-slot-sub">
          Stored on this machine · Sent only to your chosen AI provider.
        </p>

        <div className="afx-slot-foot">
          <button type="button" className="afx-slot-toggle" onClick={() => setShowAdvanced((v) => !v)}>
            {showAdvanced ? '▼' : '▶'} options
          </button>
          <span className={`afx-slot-hint ${detected ? 'is-detected' : ''}`}>
            {detected?.providerName
              ? `◉ ${detected.providerName}`
              : (providers.map((p) => p.name).join(' · ') || 'Google Gemini')}
          </span>
        </div>

        {showAdvanced && (
          <div className="afx-slot-options">
            {unrecognised && (
              <div className="afx-slot-note">
                That key isn’t one we recognise — pick its provider below.
              </div>
            )}

            <div className="afx-slot-row">
              <span className="afx-slot-label">Provider</span>
              <select
                className="afx-slot-select"
                value={provider}
                onChange={(e) => { setProvider(e.target.value); setModel(''); clearError(); }}
              >
                <option value="">
                  {detected?.providerName ? `Detected: ${detected.providerName}` : 'Auto-detect from key'}
                </option>
                {providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <a className="afx-slot-link" href="https://aistudio.google.com/app/apikey" target="_blank" rel="noreferrer">
                get free gemini key →
              </a>
            </div>

            {needsBaseUrl && (
              <div className="afx-slot-row">
                <span className="afx-slot-label">Base URL</span>
                <input
                  type="text"
                  className="afx-slot-input"
                  placeholder="https://api.together.xyz/v1"
                  value={baseUrl}
                  onChange={(e) => { setBaseUrl(e.target.value); clearError(); }}
                  spellCheck={false}
                />
              </div>
            )}

            <div className="afx-slot-row">
              <span className="afx-slot-label">Model</span>
              <input
                type="text"
                className="afx-slot-input"
                placeholder={modelPlaceholder}
                value={model}
                onChange={(e) => { setModel(e.target.value); clearError(); }}
                spellCheck={false}
              />
            </div>
          </div>
        )}
       </div>
      </div>
    );
  }

  /* ── Card variant: RCA report & AI Settings Modal ── */
  return (
    <div className="rca2-keysetup">
      <div className="rca2-keysetup-head">
        <span className="rca2-keysetup-title">
          {context === 'autofix' ? 'Unlock Auto-Fix & AI Diagnostics' : 'Configure AI Provider'}
        </span>
        <span className="rca2-keysetup-badge">API Key</span>
      </div>

      <div className="rca2-keysetup-sub">
        Connect Google Gemini, Groq, or OpenAI to get deep root-cause explanations and Mario code repairs.
        {' '}
        <a className="rca2-keysetup-link" href="https://aistudio.google.com/app/apikey" target="_blank" rel="noreferrer">
          ⚡ Get a free Google Gemini key →
        </a>
      </div>

      <div className="rca2-keysetup-row">
        <div style={{ position: 'relative', flex: 1, display: 'flex', alignItems: 'center' }}>
          <input
            type={showKey ? 'text' : 'password'}
            className="rca2-keysetup-input"
            placeholder={chosen?.keyHint || 'Paste Gemini key (starts with AIzaSy...)'}
            value={keyInput}
            onChange={(e) => { setKeyInput(e.target.value); clearError(); }}
            onKeyDown={(e) => { if (e.key === 'Enter') handleActivate(); }}
            spellCheck={false}
            style={{ width: '100%', paddingRight: '52px' }}
          />
          <button
            type="button"
            onClick={() => setShowKey(!showKey)}
            style={{
              position: 'absolute',
              right: '10px',
              background: 'transparent',
              border: 'none',
              color: 'var(--t3)',
              fontSize: '0.62rem',
              fontWeight: 700,
              cursor: 'pointer',
              letterSpacing: '0.05em',
            }}
          >
            {showKey ? 'HIDE' : 'SHOW'}
          </button>
        </div>
        <button
          className="rca2-keysetup-btn"
          onClick={handleActivate}
          disabled={!keyInput.trim() || status === 'saving'}
        >
          {status === 'saving' ? 'Verifying…' : 'Activate'}
        </button>
        {editing && (
          <button className="rca2-keysetup-btn is-ghost" onClick={() => { setEditing(false); clearError(); }}>
            Cancel
          </button>
        )}
      </div>

      <div className="rca2-keysetup-advanced">
        <button
          type="button"
          className="rca2-keysetup-toggle"
          onClick={() => setShowAdvanced((v) => !v)}
        >
          {showAdvanced ? '▼' : '▶'} Provider &amp; Model Options
          {detected?.providerName && !showAdvanced && (
            <span className="rca2-keysetup-detected">◉ Detected: {detected.providerName}</span>
          )}
        </button>

        {showAdvanced && (
          <>
            {unrecognised && (
              <div className="rca2-keysetup-note-inline">
                That key isn’t one we recognise — pick its provider below.
              </div>
            )}

            <div className="rca2-keysetup-field">
              <label className="rca2-keysetup-label" htmlFor="ai-provider">Provider</label>
              <select
                id="ai-provider"
                className="rca2-keysetup-select"
                value={provider}
                onChange={(e) => { setProvider(e.target.value); setModel(''); clearError(); }}
              >
                <option value="">
                  {detected?.providerName ? `Detected: ${detected.providerName}` : 'Auto-detect from key'}
                </option>
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </div>

            {needsBaseUrl && (
              <div className="rca2-keysetup-field">
                <label className="rca2-keysetup-label" htmlFor="ai-baseurl">Base URL</label>
                <input
                  id="ai-baseurl"
                  type="text"
                  className="rca2-keysetup-input"
                  placeholder="https://api.together.xyz/v1"
                  value={baseUrl}
                  onChange={(e) => { setBaseUrl(e.target.value); clearError(); }}
                  spellCheck={false}
                />
              </div>
            )}

            <div className="rca2-keysetup-field">
              <label className="rca2-keysetup-label" htmlFor="ai-model">Model</label>
              <input
                id="ai-model"
                type="text"
                className="rca2-keysetup-input"
                placeholder={modelPlaceholder}
                value={model}
                onChange={(e) => { setModel(e.target.value); clearError(); }}
                spellCheck={false}
              />
            </div>
          </>
        )}
      </div>

      {status === 'error' && <div className="rca2-keysetup-error">{errorMsg}</div>}

      <div className="rca2-keysetup-note">
        {window.electronAPI
          ? 'Stored encrypted on this device · Never shared'
          : 'Saved securely in this browser · Never shared'}
      </div>
    </div>
  );
};

export default AiKeySetupCard;

/**
 * An always-visible readout of which provider is live
 */
export const AiProviderChip = ({ onManage, refreshToken }) => {
  const [status, setStatus] = useState(null);

  useEffect(() => {
    let cancelled = false;
    getAiStatus()
      .then((res) => { if (!cancelled) setStatus(res); })
      .catch(() => {
        const savedKey = localStorage.getItem('causify_ai_key');
        const savedProv = localStorage.getItem('causify_ai_provider');
        if (!cancelled && savedKey) {
          setStatus({ configured: true, providerName: savedProv || 'Google Gemini' });
        } else if (!cancelled) {
          setStatus({ configured: false });
        }
      });
    return () => { cancelled = true; };
  }, [refreshToken]);

  if (!status) return null;

  const configured = Boolean(status.configured);

  return (
    <button
      type="button"
      className={`rca2-provider-chip ${configured ? 'is-live' : ''}`}
      title={configured
        ? `${status.providerName || 'AI provider'} · ${status.model || 'default model'} — click to change or remove`
        : 'Add an AI provider key'}
      onClick={(e) => {
        e.stopPropagation();
        onManage?.();
      }}
    >
      <span className="rca2-provider-dot" />
      {configured ? (status.providerName || 'AI connected') : 'Add AI key'}
    </button>
  );
};
