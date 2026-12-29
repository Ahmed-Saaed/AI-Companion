/**
 * WHY THIS FOUNDATION SHELL EXISTS IN src/features/foundation:
 * Per Spec 0001 and expo-project-structure, src/app/* holds pure Expo Router route files
 * while domain screens live in src/features/*. This minimal foundation shell verifies
 * end-to-end compilation of @ai-companion/shared, Redux Toolkit client state, RTK Query
 * /ready health checks, and English LTR / Arabic RTL directional layout readiness without
 * pre-empting Feature 4's full editorial design system.
 */
import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  DOCUMENT_INGESTION_STATES,
  EMBEDDING_VECTOR_DIMENSIONS,
  SYSTEM_LIMITS,
} from '@ai-companion/shared';
import { useGetApiReadinessQuery } from '@/core/api/base-api';
import { useAppDispatch, useAppSelector } from '@/core/store/hooks';
import {
  setQuotaModePreview,
  setUiLanguage,
} from '@/core/store/ui-preferences.slice';
import { isRtlLanguage } from '@/shared/utils/direction';

const COPY = {
  en: {
    heading: 'AI Companion Foundation',
    subtitle:
      'Bilingual personal knowledge library scaffold connected to shared Zod contracts, Redux Toolkit, and RTK Query.',
    languageToggle: 'Switch preview to العربية (RTL)',
    quotaManaged: 'Managed Paid Quota (< $0.75 starter)',
    quotaByok: 'Free BYOK Mode ($0.00 cost to us)',
    apiStatusLabel: 'Backend /ready status',
    apiOfflineNote: 'Offline or waiting for local API server',
    contractsLabel: 'Shared workspace invariants',
  },
  ar: {
    heading: 'أساس رفيق المعرفة الذكي',
    subtitle:
      'هيكل المكتبة المعرفية ثنائي اللغة متصل بعقود Zod المشتركة وإدارة الحالة عبر Redux Toolkit و RTK Query.',
    languageToggle: 'التبديل إلى English (LTR)',
    quotaManaged: 'باقة مدفوعة مُدارة',
    quotaByok: 'وضع مجاني بمفتاح المستخدم الخاص (BYOK)',
    apiStatusLabel: 'حالة جاهزية الخادم (/ready)',
    apiOfflineNote: 'غير متصل حالياً بانتظار تشغيل الخادم المحلي',
    contractsLabel: 'ثوابت العقود المشتركة',
  },
} as const;

export function FoundationShellScreen() {
  const dispatch = useAppDispatch();
  const { language, quotaModePreview } = useAppSelector(
    (state) => state.uiPreferences,
  );
  const { data: readiness, isFetching, isError, refetch } = useGetApiReadinessQuery();

  const rtl = isRtlLanguage(language);
  const text = COPY[language];
  const textAlign = rtl ? 'right' : 'left';
  const rowDirection = rtl ? 'row-reverse' : 'row';

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.container}>
        <Text
          style={[
            styles.heading,
            { textAlign, writingDirection: rtl ? 'rtl' : 'ltr' },
          ]}
        >
          {text.heading}
        </Text>
        <Text
          style={[
            styles.subtitle,
            { textAlign, writingDirection: rtl ? 'rtl' : 'ltr' },
          ]}
        >
          {text.subtitle}
        </Text>

        <View style={styles.card}>
          <Pressable
            accessibilityRole="button"
            onPress={() => dispatch(setUiLanguage(language === 'en' ? 'ar' : 'en'))}
            style={styles.button}
          >
            <Text style={styles.buttonLabel}>{text.languageToggle}</Text>
          </Pressable>

          <View style={[styles.modeRow, { flexDirection: rowDirection }]}>
            <Pressable
              accessibilityRole="button"
              onPress={() => dispatch(setQuotaModePreview('byok'))}
              style={[
                styles.chip,
                quotaModePreview === 'byok' && styles.chipActive,
              ]}
            >
              <Text style={styles.chipText}>{text.quotaByok}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => dispatch(setQuotaModePreview('managed'))}
              style={[
                styles.chip,
                quotaModePreview === 'managed' && styles.chipActive,
              ]}
            >
              <Text style={styles.chipText}>{text.quotaManaged}</Text>
            </Pressable>
          </View>
        </View>

        <View style={styles.card}>
          <Text style={[styles.sectionTitle, { textAlign }]}>
            {text.apiStatusLabel}
          </Text>
          <Text style={[styles.bodyText, { textAlign }]}>
            {isFetching
              ? 'Checking...'
              : isError || !readiness
                ? text.apiOfflineNote
                : `${readiness.status} (${readiness.adapterMode} mode, ${Object.keys(readiness.checks).length} ports wired)`}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => void refetch()}
            style={styles.secondaryButton}
          >
            <Text style={styles.secondaryButtonLabel}>Retry /ready check</Text>
          </Pressable>
        </View>

        <View style={styles.card}>
          <Text style={[styles.sectionTitle, { textAlign }]}>
            {text.contractsLabel}
          </Text>
          <Text style={[styles.bodyText, { textAlign }]}>
            Vector dimensions: {EMBEDDING_VECTOR_DIMENSIONS}
          </Text>
          <Text style={[styles.bodyText, { textAlign }]}>
            Ingestion lifecycle states: {DOCUMENT_INGESTION_STATES.length}
          </Text>
          <Text style={[styles.bodyText, { textAlign }]}>
            Max book upload: {SYSTEM_LIMITS.maxFileBytes / (1024 * 1024)} MB /{' '}
            {SYSTEM_LIMITS.maxBookPages} pages
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#F7F4EE',
  },
  container: {
    padding: 20,
    gap: 16,
  },
  heading: {
    fontSize: 26,
    fontWeight: '700',
    color: '#1E242B',
  },
  subtitle: {
    fontSize: 15,
    lineHeight: 22,
    color: '#4A5562',
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 16,
    gap: 12,
    borderWidth: 1,
    borderColor: '#E5DFD3',
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: '#1E242B',
  },
  bodyText: {
    fontSize: 14,
    lineHeight: 20,
    color: '#374151',
  },
  button: {
    backgroundColor: '#1E242B',
    borderRadius: 8,
    paddingVertical: 12,
    paddingHorizontal: 14,
    alignItems: 'center',
  },
  buttonLabel: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
  },
  secondaryButton: {
    borderWidth: 1,
    borderColor: '#1E242B',
    borderRadius: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  secondaryButtonLabel: {
    color: '#1E242B',
    fontSize: 13,
    fontWeight: '600',
  },
  modeRow: {
    gap: 8,
    flexWrap: 'wrap',
  },
  chip: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 10,
    backgroundColor: '#F8FAFC',
  },
  chipActive: {
    borderColor: '#1E242B',
    backgroundColor: '#EAE4D7',
  },
  chipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#1E242B',
  },
});
