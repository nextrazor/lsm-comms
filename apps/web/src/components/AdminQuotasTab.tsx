import type { SystemSettingsDTO } from "@lsm/shared/client";
import { Gauge, Save } from "lucide-react";
import { ADMIN_CLS } from "./adminPanelUtils";
import { Button } from "./ui/Primitives";

const { inp: INP, card: CARD } = ADMIN_CLS;

type NumericSettingKey =
  | "maxAttachmentMb"
  | "defaultUserStorageQuotaMb"
  | "globalStorageQuotaGb"
  | "maxRecordingDurationMinutes"
  | "updateDownloadMaxMbps"
  | "updateDownloadDuringCallsMaxMbps"
  | "updateDownloadMaxConcurrent"
  | "autoDeployBuildMaxCpus"
  | "dockerBuildCacheKeepGb";

interface NumericFieldSpec {
  label: string;
  key: NumericSettingKey;
  testId: string;
  min: number;
  max: number;
  hint?: string;
}

const QUOTA_FIELDS: readonly NumericFieldSpec[] = [
  {
    label: "Макс. размер одного вложения (МБ)",
    key: "maxAttachmentMb",
    testId: "admin-setting-max-attachment-mb",
    min: 1,
    max: 500,
  },
  {
    label: "Квота хранилища на пользователя (МБ)",
    key: "defaultUserStorageQuotaMb",
    testId: "admin-setting-user-quota-mb",
    min: 10,
    max: 1_000_000,
  },
  {
    label: "Глобальная квота сервера (ГБ)",
    key: "globalStorageQuotaGb",
    testId: "admin-setting-global-quota-gb",
    min: 1,
    max: 100_000,
  },
  {
    label: "Макс. длительность записи (минуты)",
    key: "maxRecordingDurationMinutes",
    testId: "admin-setting-max-recording-min",
    min: 5,
    max: 1440,
  },
];

const UPDATE_POLICY_FIELDS: readonly NumericFieldSpec[] = [
  {
    label: "Макс. скорость скачивания обновлений (Мбит/с)",
    key: "updateDownloadMaxMbps",
    testId: "admin-setting-update-max-mbps",
    min: 0,
    max: 1000,
    hint: "На клиента (0 — без ограничения). 12 Мбит/с ≈ 1.5 МБ/с.",
  },
  {
    label: "Скорость обновлений во время встреч (Мбит/с)",
    key: "updateDownloadDuringCallsMaxMbps",
    testId: "admin-setting-update-calls-mbps",
    min: 0,
    max: 1000,
    hint: "Автоснижение при активных звонках (0 — основной лимит).",
  },
  {
    label: "Макс. одновременных загрузок обновлений",
    key: "updateDownloadMaxConcurrent",
    testId: "admin-setting-update-max-concurrent",
    min: 0,
    max: 100,
    hint: "На весь сервер (сверх лимита — HTTP 429; 0 — без лимита).",
  },
  {
    label: "Лимит vCPU при сборке обновлений (автодеплой)",
    key: "autoDeployBuildMaxCpus",
    testId: "admin-setting-deploy-max-cpus",
    min: 1,
    max: 16,
    hint: "Ограничение CPU контейнера сборки инсталляторов.",
  },
  {
    label: "Кэш сборки Docker после деплоя (ГБ)",
    key: "dockerBuildCacheKeepGb",
    testId: "admin-setting-docker-cache-keep-gb",
    min: 1,
    max: 100,
    hint: "Сколько ГБ Build Cache сохранять при автоочистке.",
  },
];

interface AdminQuotasTabProps {
  settingsForm: SystemSettingsDTO;
  savingSettings: boolean;
  onChange: (next: SystemSettingsDTO) => void;
  onSave: () => Promise<void>;
}

export function AdminQuotasTab({
  settingsForm,
  savingSettings,
  onChange,
  onSave,
}: AdminQuotasTabProps) {
  const renderField = (field: NumericFieldSpec) => (
    <label key={field.key} className="block space-y-1">
      <span className="text-xs font-medium text-slate-300">{field.label}</span>
      <input
        type="number"
        min={field.min}
        max={field.max}
        data-testid={field.testId}
        value={settingsForm[field.key]}
        onChange={(e) => onChange({ ...settingsForm, [field.key]: Number(e.target.value) })}
        className={`w-full px-3 py-1.5 ${INP}`}
      />
      {field.hint ? <span className="block text-[11px] text-slate-500">{field.hint}</span> : null}
    </label>
  );

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void onSave();
      }}
      className={`max-w-3xl space-y-5 ${CARD} p-4`}
    >
      <div>
        <h2 className="text-sm font-semibold text-white">Квоты хранилища и политики записи</h2>
        <p className="mt-0.5 text-xs text-slate-400">
          Ограничения проверяются на бэкенде при каждой загрузке вложений и запуске записи встреч.
        </p>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">{QUOTA_FIELDS.map(renderField)}</div>
      <label className="flex items-center gap-2.5 rounded-lg border border-white/[0.06] bg-surface-subtle p-3 cursor-pointer">
        <input
          type="checkbox"
          data-testid="admin-setting-allow-av-recording"
          checked={settingsForm.allowAudioVideoRecording}
          onChange={(e) =>
            onChange({ ...settingsForm, allowAudioVideoRecording: e.target.checked })
          }
          className="h-4 w-4 rounded border-white/20 bg-surface-elevated accent-violet-500"
        />
        <div>
          <div className="text-xs font-medium text-white">
            Разрешить аудио/видео запись встреч (Egress)
          </div>
          <div className="text-[11px] text-slate-400">
            При отключении запуск новых записей заблокируется (HTTP 403).
          </div>
        </div>
      </label>

      <div className="border-t border-white/[0.06] pt-4">
        <div className="flex items-center gap-2">
          <Gauge className="h-4 w-4 text-violet-400" />
          <h3 className="text-sm font-semibold text-white">
            Обновления клиентов и обслуживание стенда
          </h3>
        </div>
        <p className="mt-0.5 text-xs text-slate-400">
          Ограничения скорости и параллельности скачивания обновлений применяются на лету без
          перезапуска сервера, чтобы загрузки не мешали ВКС. Параметры CPU и кэша Docker читаются
          воркером автодеплоя.
        </p>
        <div className="mt-3.5 grid grid-cols-1 gap-4 sm:grid-cols-2">
          {UPDATE_POLICY_FIELDS.map(renderField)}
        </div>
      </div>

      <div className="flex justify-end">
        <Button
          type="submit"
          variant="primary"
          size="sm"
          data-testid="admin-settings-save-btn"
          loading={savingSettings}
          icon={<Save className="h-3.5 w-3.5" />}
        >
          {savingSettings ? "Сохранение..." : "Сохранить политики"}
        </Button>
      </div>
    </form>
  );
}
