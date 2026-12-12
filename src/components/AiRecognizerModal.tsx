import { useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import {
  MockDemoRecognizer,
  parseRecognizedFloorPlanJson,
  RECOGNIZER_SCHEMA_EXAMPLE,
  type RecognizedFloorPlan,
} from '../services/recognizer';

interface AiRecognizerModalProps {
  open: boolean;
  onClose: () => void;
  onApply: (plan: RecognizedFloorPlan, mode: 'replace' | 'append') => void;
}

const demoRecognizer = new MockDemoRecognizer();

export function AiRecognizerModal({
  open,
  onClose,
  onApply,
}: AiRecognizerModalProps) {
  const [jsonText, setJsonText] = useState(RECOGNIZER_SCHEMA_EXAMPLE);
  const [error, setError] = useState<string | null>(null);
  const [runningMock, setRunningMock] = useState(false);

  if (!open) return null;

  const handleRunMock = async () => {
    setError(null);
    setRunningMock(true);
    try {
      const dummyFile = new Blob(['demo'], { type: 'image/png' });
      const result = await demoRecognizer.recognize(dummyFile);
      setJsonText(JSON.stringify(result, null, 2));
    } catch (err) {
      setError(err instanceof Error ? err.message : '模拟识图失败');
    } finally {
      setRunningMock(false);
    }
  };

  const handleImport = (mode: 'replace' | 'append') => {
    setError(null);
    try {
      const plan = parseRecognizedFloorPlanJson(jsonText);
      onApply(plan, mode);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : '导入失败');
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ai-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h3 id="ai-modal-title" className="modal-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Sparkles size={17} style={{ color: 'var(--accent)' }} />
            AI 户型识图协议（V2 预留接口）
          </h3>
          <button type="button" className="btn btn-icon btn-sm" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <div className="status-banner info">
            <span style={{ fontWeight: 600 }}>两步走可扩展架构</span>
            <span style={{ fontSize: 12 }}>
              本工具已抽离独立的 <span className="mono">FloorPlanRecognizer</span> 适配器接口。后续接入任何视觉大模型 API，只需返回下方统一结构的 JSON（所有尺寸单位为 mm），即可直接生成可微调的墙体、门窗与家具方块。
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span className="field-label">识别结果 JSON（可直接修改或粘贴外部输出）</span>
            <button
              id="btn-run-mock-ai"
              type="button"
              className="btn btn-soft btn-sm"
              onClick={handleRunMock}
              disabled={runningMock}
            >
              <Sparkles size={13} />
              <span>{runningMock ? '模拟识别中…' : '试跑模拟 AI 识图'}</span>
            </button>
          </div>

          <textarea
            id="ai-json-textarea"
            className="code-textarea"
            value={jsonText}
            onChange={(e) => setJsonText(e.target.value)}
            spellCheck={false}
          />

          {error && <div className="status-banner danger">{error}</div>}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={onClose}>
            取消
          </button>
          <button
            id="btn-import-ai-append"
            type="button"
            className="btn"
            onClick={() => handleImport('append')}
          >
            追加到画布
          </button>
          <button
            id="btn-import-ai-replace"
            type="button"
            className="btn btn-primary"
            onClick={() => handleImport('replace')}
          >
            替换导入画布
          </button>
        </div>
      </div>
    </div>
  );
}
