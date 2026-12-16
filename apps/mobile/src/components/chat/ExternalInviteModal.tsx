import { Ionicons } from "@expo/vector-icons";
import type { ExternalInviteDTO } from "@lsm/shared/client";
import { useEffect, useState } from "react";
import { Share, Text, View } from "react-native";
import { mobileApi } from "../../api";
import { formatShortDateTime, useAppTheme } from "../../theme";
import { Btn, copyText, createThemedStyles, ErrorBanner, FormField, ModalSheet } from "../../ui";

interface ExternalInviteModalProps {
  visible: boolean;
  serverUrl: string;
  token: string;
  onClose: () => void;
}

export function ExternalInviteModal({
  visible,
  serverUrl,
  token,
  onClose,
}: ExternalInviteModalProps) {
  const { colors } = useAppTheme();
  const s = useStyles();
  const [label, setLabel] = useState("");
  const [invite, setInvite] = useState<ExternalInviteDTO | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setLabel("");
    setInvite(null);
    setCopied(false);
    setErr(null);
  }, [visible]);

  const inviteUrl = invite ? `${serverUrl.replace(/\/+$/, "")}${invite.invitePath}` : "";

  const handleCreate = async () => {
    setLoading(true);
    setErr(null);
    setCopied(false);
    try {
      const res = await mobileApi.createExternalInvite(serverUrl, token, label.trim() || undefined);
      setInvite(res.invite);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Не удалось создать приглашение");
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = async () => {
    if (!inviteUrl) return;
    await copyText(inviteUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleShare = async () => {
    if (!inviteUrl) return;
    await Share.share({
      message: `Приглашение в личный чат LSM.Comms: ${inviteUrl}`,
      url: inviteUrl,
    });
  };

  return (
    <ModalSheet
      visible={visible}
      onClose={onClose}
      dirty={!invite && label.trim().length > 0}
      title="Пригласить внешнего собеседника"
      subtitle="Одноразовая ссылка на личный чат (1-на-1)"
      maxHeight="75%"
    >
      {err ? <ErrorBanner message={err} onDismiss={() => setErr(null)} /> : null}

      {!invite ? (
        <View style={s.body}>
          <FormField
            label="Комментарий или имя (необязательно)"
            value={label}
            onChangeText={setLabel}
            placeholder="Например: Подрядчик Иван"
            maxLength={80}
          />
          <Text style={s.hint}>
            Внешний гость сможет перейти по ссылке и общаться с вами в личном чате с пометкой
            «Внешний».
          </Text>
          <View style={s.actions}>
            <Btn label="Отмена" variant="ghost" onPress={onClose} />
            <Btn
              label="Создать ссылку"
              variant="primary"
              loading={loading}
              onPress={() => {
                void handleCreate();
              }}
            />
          </View>
        </View>
      ) : (
        <View style={s.body}>
          <View style={s.resultBox}>
            <View style={s.resultHeader}>
              <Ionicons name="link-outline" size={18} color={colors.primary} />
              <Text style={s.resultTitle}>
                {invite.label ? `Для: ${invite.label}` : "Ссылка готова"}
              </Text>
            </View>
            <Text selectable style={s.urlText}>
              {inviteUrl}
            </Text>
            <Text style={s.expiresText}>
              Действительна до {formatShortDateTime(invite.expiresAt)}
            </Text>
          </View>
          <View style={s.actions}>
            <Btn
              label={copied ? "Скопировано" : "Копировать"}
              variant={copied ? "secondary" : "primary"}
              onPress={() => {
                void handleCopy();
              }}
            />
            <Btn
              label="Поделиться"
              variant="secondary"
              onPress={() => {
                void handleShare();
              }}
            />
          </View>
          <Btn
            label="Создать ещё одну"
            variant="ghost"
            size="sm"
            onPress={() => {
              setInvite(null);
              setLabel("");
            }}
          />
        </View>
      )}
    </ModalSheet>
  );
}

const useStyles = createThemedStyles((c) => ({
  body: {
    gap: 12,
    paddingBottom: 8,
  },
  hint: {
    fontSize: 13,
    lineHeight: 18,
    color: c.textSecondary,
  },
  actions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 8,
    marginTop: 4,
  },
  resultBox: {
    padding: 12,
    borderRadius: 12,
    backgroundColor: c.surfaceAlt,
    borderWidth: 1,
    borderColor: c.surfaceBorder,
    gap: 8,
  },
  resultHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  resultTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: c.text,
  },
  urlText: {
    fontSize: 13,
    color: c.primary,
    fontWeight: "500",
  },
  expiresText: {
    fontSize: 12,
    color: c.textMuted,
  },
}));
