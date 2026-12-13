import { useState } from 'react';
import {
  Check,
  Copy,
  Link2,
  PlugZap,
  Radio,
  Terminal,
  Unplug,
  X,
} from 'lucide-react';
import type { RoomSyncStatus } from '../hooks/useRoomSync';

interface RemoteControlModalProps {
  open: boolean;
  status: RoomSyncStatus;
  roomId: string | null;
  connectedClients: number;
  version: number;
  lastRemoteUpdateAt: number | null;
  errorMessage: string | null;
  busy: boolean;
  shareUrl: string | null;
  cliCommand: string | null;
  onClose: () => void;
  onCreateRoom: () => void;
  onJoinRoom: (input: string, explicitToken?: string) => Promise<boolean>;
  onDisconnect: () => void;
}

export function RemoteControlModal({
  open,
  status,
  roomId,
  connectedClients,
  version,
  lastRemoteUpdateAt,
  errorMessage,
  busy,
  shareUrl,
  cliCommand,
  onClose,
  onCreateRoom,
  onJoinRoom,
  onDisconnect,
}: RemoteControlModalProps) {
  const [joinInput, setJoinInput] = useState('');
  const [joinToken, setJoinToken] = useState('');
  const [copiedKey, setCopiedKey] = useState<'cli' | 'url' | null>(null);

  if (!open) return null;

  const isConnectedOrActive = Boolean(roomId);

  const handleCopy = async (key: 'cli' | 'url', text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Fallback: prompt selection isn't needed; ignore clipboard denial
    }
  };

  const handleJoinSubmit = async () => {
    const ok = await onJoinRoom(joinInput, joinToken);
    if (ok) {
      setJoinInput('');
      setJoinToken('');
    }
  };

  const statusLabel =
    status === 'connected'
      ? '实时已连接'
      : status === 'reconnecting'
        ? '网络重连中…'
        : status === 'connecting'
          ? '正在握手连接…'
          : status === 'error'
            ? '连接异常'
            : '未开启';

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="remote-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h3
            id="remote-modal-title"
            className="modal-title"
            style={{ display: 'flex', alignItems: 'center', gap: 8 }}
          >
            <Radio size={17} style={{ color: 'var(--accent)' }} />
            Agent 远程控制与实时画布
          </h3>
          <button type="button" className="btn btn-icon btn-sm" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          {errorMessage && (
            <div className="alert-banner alert-danger" style={{ marginBottom: 4 }}>
              {errorMessage}
            </div>
          )}

          {!isConnectedOrActive ? (
            <>
              <div className="remote-hero-box">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
                  <Terminal size={16} style={{ color: 'var(--accent)' }} />
                  <span>方式一：把当前画布交给 Agent 远程绘制 / 微调</span>
                </div>
                <p className="hint-text" style={{ margin: '6px 0 12px' }}>
                  开启云端实时房间后，AI Agent 可通过 <code>chijian</code> CLI 直接往你的画布里画墙、摆家具、做过道净距体检，网页端毫秒级同步画面，你也能随时手动拖拽修改。
                </p>
                <button
                  id="btn-create-remote-room"
                  type="button"
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={onCreateRoom}
                >
                  <PlugZap size={15} />
                  <span>{busy ? '正在创建实时房间…' : '开启远程控制房间'}</span>
                </button>
              </div>

              <div className="remote-divider">
                <span>或</span>
              </div>

              <div className="field-group">
                <span className="field-label" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Link2 size={14} />
                  方式二：输入 Agent 发来的房间链接或房间号加入观看
                </span>
                <input
                  id="input-join-room"
                  type="text"
                  className="text-input mono"
                  placeholder="粘贴完整链接 (?room=...&token=...) 或输入 roomId:token"
                  value={joinInput}
                  onChange={(e) => setJoinInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleJoinSubmit();
                  }}
                />
                {!joinInput.includes('token=') && !joinInput.includes(':') && joinInput.trim().length > 0 && (
                  <input
                    type="text"
                    className="text-input mono"
                    placeholder="输入房间口令 token"
                    value={joinToken}
                    onChange={(e) => setJoinToken(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleJoinSubmit();
                    }}
                  />
                )}
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 4 }}>
                  <button
                    id="btn-join-remote-room"
                    type="button"
                    className="btn btn-soft"
                    disabled={busy || !joinInput.trim()}
                    onClick={() => void handleJoinSubmit()}
                  >
                    加入远程房间
                  </button>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="remote-status-card">
                <div className="remote-status-row">
                  <span
                    className={`remote-pill ${
                      status === 'connected'
                        ? 'ok'
                        : status === 'error'
                          ? 'err'
                          : 'warn'
                    }`}
                  >
                    <span className="remote-dot" />
                    {statusLabel}
                  </span>
                  <span className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    房间号: <strong>{roomId}</strong> · 版本 v{version} · 在线 {connectedClients}
                  </span>
                </div>
                {lastRemoteUpdateAt && (
                  <div className="hint-text" style={{ marginTop: 6 }}>
                    最近收到远程画图同步：{new Date(lastRemoteUpdateAt).toLocaleTimeString()}
                  </div>
                )}
              </div>

              {cliCommand && (
                <div className="field-group">
                  <span className="field-label" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Terminal size={14} style={{ color: 'var(--accent)' }} />
                    1. 发给 AI Agent 执行接入（只需运行一次）
                  </span>
                  <div className="copy-row">
                    <code className="copy-code">{cliCommand}</code>
                    <button
                      type="button"
                      className="btn btn-soft btn-sm"
                      onClick={() => void handleCopy('cli', cliCommand)}
                    >
                      {copiedKey === 'cli' ? <Check size={14} /> : <Copy size={14} />}
                      <span>{copiedKey === 'cli' ? '已复制' : '复制命令'}</span>
                    </button>
                  </div>
                  <span className="hint-text">
                    接入后，Agent 运行 <code>chijian rect</code> / <code>chijian wall add</code> / <code>chijian furniture add</code> / <code>chijian check</code> 会直接控制当前画布。
                  </span>
                </div>
              )}

              {shareUrl && (
                <div className="field-group">
                  <span className="field-label" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Link2 size={14} style={{ color: 'var(--accent)' }} />
                    2. 协作 / 浏览器实时观看链接
                  </span>
                  <div className="copy-row">
                    <code className="copy-code">{shareUrl}</code>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void handleCopy('url', shareUrl)}
                    >
                      {copiedKey === 'url' ? <Check size={14} /> : <Copy size={14} />}
                      <span>{copiedKey === 'url' ? '已复制' : '复制链接'}</span>
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        <div className="modal-footer" style={{ justifyContent: isConnectedOrActive ? 'space-between' : 'flex-end' }}>
          {isConnectedOrActive && (
            <button
              id="btn-disconnect-remote"
              type="button"
              className="btn btn-danger"
              onClick={onDisconnect}
            >
              <Unplug size={15} />
              <span>断开远程控制</span>
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>
            {isConnectedOrActive ? '完成（保持后台连接）' : '关闭'}
          </button>
        </div>
      </div>
    </div>
  );
}
