/* -------------------------------------------------------
 * AiSettingsModal.jsx — AI Provider & API Key Modal
 * ------------------------------------------------------- */

import React, { useEffect } from 'react';
import useEditorStore from '../../store/useEditorStore';
import AiKeySetupCard from '../Output/AiKeySetupCard';

const AiSettingsModal = () => {
  const isAiModalOpen = useEditorStore((s) => s.isAiModalOpen);
  const closeAiModal = useEditorStore((s) => s.closeAiModal);

  // Close on Escape key
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && isAiModalOpen) {
        closeAiModal();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isAiModalOpen, closeAiModal]);

  if (!isAiModalOpen) return null;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 20000,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'rgba(0, 0, 0, 0.8)',
        backdropFilter: 'blur(10px)',
        WebkitBackdropFilter: 'blur(10px)',
        padding: '20px',
        animation: 'fadeIn 0.2s ease-out',
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) closeAiModal();
      }}
    >
      <div
        style={{
          width: '100%',
          maxWidth: '560px',
          background: '#0e1017',
          border: '1px solid rgba(0, 162, 255, 0.35)',
          borderRadius: '8px',
          boxShadow: '0 24px 60px rgba(0, 0, 0, 0.9), 0 0 35px rgba(0, 162, 255, 0.15)',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          maxHeight: '90vh',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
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
                background: 'rgba(0, 162, 255, 0.12)',
                border: '1px solid rgba(0, 162, 255, 0.3)',
                color: '#00A2FF',
                fontSize: '14px',
              }}
            >
              ✨
            </span>
            <div>
              <div
                style={{
                  fontFamily: 'var(--font-header, sans-serif)',
                  fontWeight: 800,
                  fontSize: '0.88rem',
                  letterSpacing: '0.04em',
                  color: '#ffffff',
                }}
              >
                AI PROVIDER CONFIGURATION
              </div>
              <div
                style={{
                  fontSize: '0.7rem',
                  color: 'var(--t3, #888899)',
                  marginTop: '1px',
                }}
              >
                Google Gemini · Groq · OpenRouter · OpenAI
              </div>
            </div>
          </div>

          <button
            onClick={closeAiModal}
            title="Close (Esc)"
            style={{
              width: '28px',
              height: '28px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'transparent',
              border: '1px solid rgba(255, 255, 255, 0.1)',
              borderRadius: '4px',
              color: 'var(--t3, #888899)',
              fontSize: '14px',
              cursor: 'pointer',
              transition: 'all 0.15s ease',
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.color = '#fff';
              e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.3)';
              e.currentTarget.style.background = 'rgba(255, 255, 255, 0.05)';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.color = 'var(--t3, #888899)';
              e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.1)';
              e.currentTarget.style.background = 'transparent';
            }}
          >
            ✕
          </button>
        </div>

        {/* Modal Body */}
        <div
          style={{
            padding: '20px',
            overflowY: 'auto',
          }}
        >
          <AiKeySetupCard
            forceVisible={true}
            context="diagnosis"
            variant="card"
            onActivated={() => {
              setTimeout(() => closeAiModal(), 1200);
            }}
          />
        </div>

        {/* Modal Footer */}
        <div
          style={{
            padding: '12px 20px',
            borderTop: '1px solid rgba(255, 255, 255, 0.06)',
            background: 'rgba(0, 0, 0, 0.3)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: '0.7rem',
            color: 'var(--t3, #777788)',
          }}
        >
          <span>💡 Keys are stored locally and never shared.</span>
          <a
            href="https://aistudio.google.com/app/apikey"
            target="_blank"
            rel="noreferrer"
            style={{
              color: '#00A2FF',
              textDecoration: 'none',
              fontWeight: 600,
            }}
          >
            Get Free Gemini Key ↗
          </a>
        </div>
      </div>
    </div>
  );
};

export default AiSettingsModal;
