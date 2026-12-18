import { useState } from 'react';
import {
  Check,
  Copy,
  Link2,
  PlugZap,
  Terminal,
  Unplug,
  X,
} from 'lucide-react';
import type { RoomSyncStatus } from '../hooks/useRoomSync';

interface RemoteControlModalProps {
  open: boolean;
  status: RoomSyncStatus;
  roomId: string | null;
  roomToken: string | null;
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
  roomToken,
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
  const [copiedKey, setCopiedKey] = useState<'prompt' | 'cli' | null>(null);

  if (!open) return null;

  const isConnectedOrActive = Boolean(roomId);

  const apiEndpoint = roomId
    ? `${window.location.origin}/api/rooms/${encodeURIComponent(roomId)}`
    : null;

  const agentPrompt =
    cliCommand && shareUrl && apiEndpoint && roomToken
      ? `请帮我连接并远程操作我正在编辑的「尺间」实时户型画布（你的每一步修改都会实时同步到我的浏览器）。

一、自动连接方式（优先用 CLI，若未发布/无 Node 则自动改用 HTTP API，不要卡住）：
- 方式 1（CLI，自动免安装或使用本机 chijian）：
  先试运行：chijian connect "${shareUrl}" && chijian inspect --json
  若提示 command not found，改用：${cliCommand} && npx -y chijian-cli inspect --json
  （也可运行 npm i -g chijian-cli 安装到全局）
- 方式 2（零依赖 HTTP API 兜底，若 CLI 不可用直接用 curl / 脚本调用）：
  读取当前画布：curl -s -H "Authorization: Bearer ${roomToken}" "${apiEndpoint}"
  发送画图指令：curl -s -X POST -H "Authorization: Bearer ${roomToken}" -H "Content-Type: application/json" -d '{"ops":[...],"includeReport":true}' "${apiEndpoint}/ops"

二、常用命令与画布规则（单位 mm，画布坐标 +X 向右、+Y 向下；CLI 长度支持 mm/cm/m）：
- rect <宽> <深> --replace / wall add|update|move|rm / opening add <wallId> swing-door|sliding-door|window --offset <n>
- furniture presets / furniture add --preset <id> --x <n> --y <n> [--rot <deg>] / check --min-passage 60cm
- 若走 HTTP /ops，常用 op 类型包括：create-rect-room, add-wall, update-wall, move-wall, add-opening, add-furniture, update-furniture, delete-furniture, set-orientation, clear

请先自行完成连接并读取当前画布，简短汇报当前房间/家具与过道体检情况，然后按我接下来的需求画图或调整布局。`
      : null;

  const handleCopy = async (key: 'prompt' | 'cli', text: string) => {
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
            <Terminal size={17} style={{ color: 'var(--accent)' }} />
            连接 CLI / AI 实时画图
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
                  <span>开启当前画布的 CLI 连接</span>
                </div>
                <p className="hint-text" style={{ margin: '6px 0 12px' }}>
                  开启独立房间后，任何电脑上的 AI 或命令行都可通过 <code>npx -y chijian-cli</code> 直接画图，并实时同步到当前画布。
                </p>
                <button
                  id="btn-create-remote-room"
                  type="button"
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={onCreateRoom}
                >
                  <PlugZap size={15} />
                  <span>{busy ? '正在创建房间…' : '开启 CLI 连接'}</span>
                </button>
              </div>

              <div className="remote-divider">
                <span>或</span>
              </div>

              <div className="field-group">
                <span className="field-label" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Link2 size={14} />
                  已有房间链接？粘贴加入观看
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
                    加入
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

              {cliCommand && agentPrompt && (
                <div className="field-group">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <span className="field-label" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <Terminal size={14} style={{ color: 'var(--accent)' }} />
                      复制发给 AI（含连接命令与用法）
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <button
                        id="btn-copy-agent-cli-only"
                        type="button"
                        className="btn btn-sm"
                        onClick={() => void handleCopy('cli', cliCommand)}
                      >
                        {copiedKey === 'cli' ? <Check size={13} /> : <Copy size={13} />}
                        <span>{copiedKey === 'cli' ? '已复制' : '仅命令'}</span>
                      </button>
                      <button
                        id="btn-copy-agent-prompt"
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => void handleCopy('prompt', agentPrompt)}
                      >
                        {copiedKey === 'prompt' ? <Check size={13} /> : <Copy size={13} />}
                        <span>{copiedKey === 'prompt' ? '已复制' : '复制发给 AI'}</span>
                      </button>
                    </div>
                  </div>
                  <pre className="copy-prompt-box">{agentPrompt}</pre>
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
              <span>断开连接</span>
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
