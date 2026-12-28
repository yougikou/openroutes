import React, { useEffect, useRef, useState } from 'react';
import { useRoute } from '@react-navigation/native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { StyleSheet, View, ScrollView, Alert, Platform, Pressable, useWindowDimensions, KeyboardAvoidingView, BackHandler } from 'react-native';
import { Image } from 'expo-image';
import * as DocumentPicker from 'expo-document-picker';
import { File as ExpoFile } from 'expo-file-system';
import * as ImagePicker from "expo-image-picker";
import * as ImageManipulator from 'expo-image-manipulator';
import DateTimePicker from '@react-native-community/datetimepicker';
import { Appbar, Text, TextInput, Chip, Menu, SegmentedButtons, Button, Surface, Snackbar, ActivityIndicator, Portal, Dialog, FAB, HelperText, IconButton, useTheme, Divider } from 'react-native-paper';
import toGeoJSON from '@mapbox/togeojson';
import tokml from 'geojson-to-kml';
import type { FeatureCollection } from 'geojson';
import i18n from '../i18n/i18n';
import { createIssue, addRouteIssueLabels, deleteUploadedFiles, uploadImgFile, uploadGeoJsonFile } from "../apis/GitHubAPI";
import { readData } from "../apis/StorageAPI";
import { extractRecordDate, extractGpxMetadataDate, calculateDistance, calculateDuration, estimateDurationFromDistance, validateAndFixGeoJson, getStartEndPoint } from "../apis/GeoDataAPI";
import Redirector from "../Redirector";
import { DOMParser } from '@xmldom/xmldom';
import { downloadFile } from '../../utils/FileHelper';
import { buildStandardGpx } from '../../utils/gpxExport';
import { getRecordedTrackGeoJson, listRecordedTracks } from '../../utils/recordedTrackStore';
import {
  COVER_COMPRESSION_STEPS,
  DEFAULT_COVER_TARGET_BYTES,
  computeResizeTarget,
  estimateBase64ByteSize,
  formatImageSize,
} from '../../utils/imageCompression';
import PageHeading from '../PageHeading';
import { layout } from '../designTokens';
import RoutePreview from '../RoutePreview';

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
type RouteData = {
  name: string | null;
  type: 'hiking' | 'walking' | 'cycling' | null;
  difficulty: 'easy' | 'normal' | 'moderate' | 'hard' | null;
  date: Date | null;
  distance_km: number | string | null;
  duration_hour: number | string | null;
  durationSource: 'recorded' | 'estimated' | 'manual';
  description: string | null;
  fileInfo: string | null;
  originFileName: string | null;
  geojsonData: FeatureCollection | null;
  coverimg: string | null;
  imgUri: string | null;
  imgBase64?: string | null;
  imgMimeType?: string | null;
  imgSizeBytes?: number | null;
  geojson: string | null;
  start_point?: number[] | null;
  end_point?: number[] | null;
};

const initialRouteData: RouteData = {
  name: null,
  type: null,
  difficulty: null,
  date: null,
  distance_km: null,
  duration_hour: null,
  durationSource: 'estimated',
  description: null,
  fileInfo: null,
  originFileName: null,
  geojsonData: null,
  coverimg: null,
  imgUri: null,
  imgBase64: null,
  imgMimeType: null,
  imgSizeBytes: null,
  geojson: null,
  start_point: null,
  end_point: null,
};

export default function ShareScreen() {
  const router = useRouter();
  const { trackId } = useLocalSearchParams<{ trackId?: string }>();
  const loadedTrackIdRef = useRef<string | null>(null);
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const isDesktop = width >= layout.desktop;
  const contentMaxWidth = isDesktop ? 1000 : layout.reading;
  const scrollViewRef = useRef<ScrollView>(null);
  const [sectionContainerY, setSectionContainerY] = useState(0);
  const [reviewCardY, setReviewCardY] = useState(0);

  const [routeData, setRouteData] = React.useState<RouteData>(initialRouteData);
  const [githubToken, setGithubToken] = useState<string | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [isCompressingImage, setIsCompressingImage] = useState(false);
  const isImportingRef = useRef(false);
  const importSeqRef = useRef(0);

  const [isSubmitDialogVisible, setSubmitDialogVisible] = useState(false);
  const [isCheckDialogVisible, setCheckDialogVisible] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);

  const [editDraft, setEditDraft] = useState<RouteData | null>(null);
  const [discardDialogVisible, setDiscardDialogVisible] = useState(false);
  const isFabDisabled = isProcessing || (Boolean(githubToken) && (!routeData.type || !routeData.difficulty));


  const updateRouteData = <K extends keyof RouteData>(key: K, value: RouteData[K]) => {
    setRouteData((previous) => {
      const next = { ...previous, [key]: value } as RouteData;
      if ((key === 'type' || key === 'distance_km') && previous.durationSource === 'estimated') {
        next.duration_hour = estimateDurationFromDistance(Number(next.distance_km), next.type);
        next.durationSource = 'estimated';
      }
      return next;
    });
  };

  const beginEditing = () => {
    setEditDraft({ ...routeData });
  };

  const updateEditDraft = <K extends keyof RouteData>(key: K, value: RouteData[K]) => {
    setEditDraft((current) => {
      if (!current) return current;
      if (key === 'duration_hour') {
        return {
          ...current,
          [key]: value === '' ? null : value,
          durationSource: 'manual',
        };
      }
      const next = { ...current, [key]: value } as RouteData;
      if (key === 'distance_km' && current.durationSource === 'estimated') {
        next.duration_hour = estimateDurationFromDistance(Number(next.distance_km), next.type);
        next.durationSource = 'estimated';
      }
      return next;
    });
  };

  const requestSubmit = () => {
    if (!routeData.type || !routeData.difficulty) {
      onToggleSnackBar(i18n.t('share_review_incomplete'));
      scrollViewRef.current?.scrollTo({ y: sectionContainerY + reviewCardY, animated: true });
      return;
    }
    if (!routeData.name?.trim() || !routeData.date) {
      onToggleSnackBar(i18n.t('share_submit_required'));
      scrollViewRef.current?.scrollTo({ y: sectionContainerY + reviewCardY, animated: true });
      return;
    }
    setSubmitDialogVisible(true);
  };

  const hasUnsavedEditChanges = () => {
    if (!editDraft) return false;
    return editDraft.name !== routeData.name
      || editDraft.type !== routeData.type
      || editDraft.difficulty !== routeData.difficulty
      || editDraft.description !== routeData.description
      || (editDraft.date?.getTime() ?? null) !== (routeData.date?.getTime() ?? null)
      || String(editDraft.distance_km ?? '') !== String(routeData.distance_km ?? '')
      || String(editDraft.duration_hour ?? '') !== String(routeData.duration_hour ?? '')
      || editDraft.durationSource !== routeData.durationSource;
  };

  const closeEditor = () => {
    if (hasUnsavedEditChanges()) {
      setDiscardDialogVisible(true);
      return;
    }
    setEditDraft(null);
  };

  const saveEditor = () => {
    if (editDraft) setRouteData((current) => ({ ...current, ...editDraft }));
    setEditDraft(null);
    setDiscardDialogVisible(false);
  };

  const [menuVisible, setMenuVisible] = useState(false);
  const openMenu = () => setMenuVisible(true);
  const closeMenu = () => setMenuVisible(false);

  const pickFile = async (): Promise<void> => {
    if (isImportingRef.current) return;
    isImportingRef.current = true;
    setIsImporting(true);
    const importSeq = ++importSeqRef.current;

    try {
      const res = await DocumentPicker.getDocumentAsync({
        type: '*/*',
        multiple: false,
        base64: false,
        copyToCacheDirectory: true,
      });

      if (importSeqRef.current !== importSeq) return;
      if (res.canceled || !res.assets || res.assets.length === 0) {
        return;
      }

      const [asset] = res.assets;

      const isGpx = /\.gpx$/i.test(asset.name);
      if (!isGpx && !/\.kml$/i.test(asset.name)) {
        if (importSeqRef.current === importSeq) setCheckDialogVisible(true);
        return;
      }

      const size = asset.file?.size ?? asset.size;
      if (typeof size === 'number' && size === 0) {
        onToggleSnackBar(i18n.t('share_file_empty'));
        return;
      }
      if (typeof size === 'number' && size > MAX_UPLOAD_BYTES) {
        onToggleSnackBar(i18n.t('share_file_too_large'));
        return;
      }
      const baseName = asset.name.slice(0, -4);

      const parseFile = (content: string, sizeKb: string) => {
        const invalidXml = () => { throw new Error('Invalid XML'); };
        const parser = new DOMParser({
          errorHandler: {
            warning: (message) => console.warn('Route file XML warning:', message),
            error: invalidXml,
            fatalError: invalidXml,
          },
        });
        const xml = parser.parseFromString(content, 'text/xml');
        if (xml.documentElement?.localName?.toLowerCase() !== (isGpx ? 'gpx' : 'kml')
          || xml.getElementsByTagName('parsererror').length) invalidXml();

        const converted = isGpx ? toGeoJSON.gpx(xml) : toGeoJSON.kml(xml);
        const fixedData = validateAndFixGeoJson(converted as FeatureCollection);
        if (!fixedData.features.some(({ geometry }) =>
          geometry.type === 'LineString' || geometry.type === 'MultiLineString')) {
          onToggleSnackBar(i18n.t('share_file_no_track'));
          return;
        }
        if (new TextEncoder().encode(JSON.stringify(fixedData)).byteLength > MAX_UPLOAD_BYTES) {
          onToggleSnackBar(i18n.t('share_geojson_too_large'));
          return;
        }
        const metadataDate = isGpx ? extractGpxMetadataDate(xml) : null;
        const recordDate = extractRecordDate(fixedData) ?? metadataDate;
        const distance = calculateDistance(fixedData);
        const recordedDuration = calculateDuration(fixedData);
        const duration = recordedDuration ?? estimateDurationFromDistance(distance, null);
        const { start_point, end_point } = getStartEndPoint(fixedData);
        const isReplacingRoute = routeData.geojsonData !== null;
        const nextRouteData: RouteData = {
          ...(isReplacingRoute ? initialRouteData : routeData),
          name: baseName,
          originFileName: baseName,
          fileInfo: `File: ${asset.name} Size: ${sizeKb} kb`,
          type: null,
          difficulty: null,
          date: recordDate,
          distance_km: distance > 0 ? distance : null,
          duration_hour: duration,
          durationSource: recordedDuration === null ? 'estimated' : 'recorded',
          geojsonData: fixedData,
          start_point,
          end_point,
        };
        // Replace route state from one complete parsed snapshot so a new file
        // cannot inherit metadata from the route that was previously open.
        setRouteData(nextRouteData);
        if (githubToken === null) onToggleSnackBar(i18n.t('share_file_info_warn'));
      };

      // Await the reader so both asynchronous reads and parsing share the catch below.
      let content: string;
      if (Platform.OS === 'web' && asset.file) {
        const file = asset.file;
        content = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onerror = reader.onabort = () => reject(reader.error);
          reader.onload = () => {
            if (typeof reader.result === 'string') resolve(reader.result);
            else reject(new Error('Expected text'));
          };
          reader.readAsText(file);
        });
      } else {
        try {
          content = await new ExpoFile(asset.uri).text();
        } catch {
          const response = await fetch(asset.uri);
          if (!response.ok) throw new Error('File read failed');
          content = await response.text();
        }
      }
      if (importSeqRef.current !== importSeq) return;
      const actualBytes = new TextEncoder().encode(content).byteLength;
      if (actualBytes === 0) {
        onToggleSnackBar(i18n.t('share_file_empty'));
        return;
      }
      if (actualBytes > MAX_UPLOAD_BYTES) {
        onToggleSnackBar(i18n.t('share_file_too_large'));
        return;
      }
      parseFile(content, (actualBytes / 1000).toFixed(1));
    } catch (error) {
      console.warn('Failed to parse route file:', error);
      if (importSeqRef.current === importSeq) onToggleSnackBar(i18n.t('share_file_parse_failed'));
    } finally {
      if (importSeqRef.current === importSeq) {
        isImportingRef.current = false;
        setIsImporting(false);
      }
    }
  };

  const pickImage = async () => {
    if (isCompressingImage) return;
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();

    if (status !== 'granted') {
      Alert.alert(
        'Permission Denied',
        'Sorry, we need camera roll permission to upload images.',
      );
      return;
    }

    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        base64: false,
        quality: 1,
      });
      if (result.canceled || !result.assets || result.assets.length === 0) return;

      setIsCompressingImage(true);
      const asset = result.assets[0];
      let sourceWidth: number | null | undefined = asset.width;
      let sourceHeight: number | null | undefined = asset.height;
      let bestImage: { uri: string; base64: string; bytes: number } | null = null;

      for (const step of COVER_COMPRESSION_STEPS) {
        const resizeTarget = computeResizeTarget(sourceWidth, sourceHeight, step.maxDimension);
        const actions: ImageManipulator.Action[] = resizeTarget ? [{ resize: resizeTarget }] : [];
        const candidate = await ImageManipulator.manipulateAsync(
          asset.uri,
          actions,
          {
            compress: step.quality,
            format: ImageManipulator.SaveFormat.JPEG,
            base64: true,
          },
        );
        if (!candidate.base64) continue;
        const candidateBytes = estimateBase64ByteSize(candidate.base64);
        if (!bestImage || candidateBytes < bestImage.bytes) {
          bestImage = { uri: candidate.uri, base64: candidate.base64, bytes: candidateBytes };
        }
        // On pickers that omit original dimensions, seed them from the first decoded output
        // and only stop early once we know the image dimensions were actually bounded.
        const hadKnownBounds = typeof sourceWidth === 'number' && sourceWidth > 0 && typeof sourceHeight === 'number' && sourceHeight > 0;
        if (!hadKnownBounds) {
          sourceWidth = candidate.width;
          sourceHeight = candidate.height;
          if (Math.max(sourceWidth, sourceHeight) > step.maxDimension) {
            continue;
          }
        }
        if (candidateBytes <= DEFAULT_COVER_TARGET_BYTES) break;
      }

      if (!bestImage) throw new Error('Could not prepare the selected image for upload.');
      updateRouteData('imgUri', bestImage.uri);
      updateRouteData('imgBase64', bestImage.base64);
      updateRouteData('imgMimeType', 'image/jpeg');
      updateRouteData('imgSizeBytes', bestImage.bytes);
    } catch (error) {
      console.warn('Failed to process selected image:', error);
      onToggleSnackBar(i18n.t('share_upload_failed'));
    } finally {
      setIsCompressingImage(false);
    }
  };

  const handleDownload = async (fileType) => {
    if (!routeData.geojsonData || !routeData.originFileName) return;

    let data;
    let mimeType;
    let fileExtension;

    switch (fileType) {
      case 'geojson':
        data = JSON.stringify(routeData.geojsonData);
        mimeType = 'application/json';
        fileExtension = 'geojson';
        break;
      case 'kml':
        data = tokml(routeData.geojsonData);
        mimeType = 'application/vnd.google-earth.kml+xml';
        fileExtension = 'kml';
        break;
      case 'gpx':
        data = buildStandardGpx(routeData.geojsonData, { title: routeData.name || routeData.originFileName });
        mimeType = 'application/gpx+xml';
        fileExtension = 'gpx';
        break;
      default:
        return;
    }

    const filename = `${routeData.originFileName.replace(/[^a-z0-9]/gi, '_').toLowerCase()}.${fileExtension}`;
    await downloadFile(data, filename, mimeType);
  };

  const handleSubmit = async () => {
    setSubmitDialogVisible(false);
    setIsProcessing(true);
    let submitted = false;
    let issueCreationStarted = false;
    const cleanupReceipts: string[] = [];
    try {
      if (routeData.geojsonData === null ||
        routeData.date === null ||
        routeData.name === null || routeData.name.trim().length === 0) {
        throw new Error(`Input data invalid. Geojson: ${routeData.geojsonData != null} Course date: ${routeData.date} Course name: ${routeData.name})`);
      }

      if (!routeData.type || !routeData.difficulty) {
        onToggleSnackBar(i18n.t('share_review_incomplete'));
        return;
      }

      if (!githubToken) {
        throw new Error("GitHub token is missing");
      }

      const timestamp = new Date().getTime();
      const sanitizedName = (routeData.originFileName || routeData.name || 'route').replace(/[^a-z0-9]/gi, '_').toLowerCase();

      let imgURL = null;
      if (routeData.imgBase64) {
        const imageAsset = await uploadImgFile(
          routeData.imgBase64,
          githubToken,
          `cover_${timestamp}.jpg`,
          routeData.imgMimeType ?? 'image/jpeg',
        );
        imgURL = imageAsset.url;
        cleanupReceipts.push(imageAsset.cleanupToken);
      }

      const jsonFileName = `${sanitizedName}_${timestamp}.geojson`;
      const geoJsonAsset = await uploadGeoJsonFile(routeData.geojsonData, githubToken, jsonFileName);
      const jsonURL = geoJsonAsset.url;
      cleanupReceipts.push(geoJsonAsset.cleanupToken);

      setRouteData((prevRouteData) => ({
        ...prevRouteData,
        coverimg: imgURL,
        geojson: jsonURL,
      }));

      issueCreationStarted = true;
      const createdIssue = await createIssue({
        ...routeData,
        coverimg: imgURL,
        geojson: jsonURL,
        start_point: routeData.start_point,
        end_point: routeData.end_point
      }, githubToken);
      submitted = true;

      const issueNumber = (createdIssue as { number?: number } | null)?.number;
      if (!Number.isSafeInteger(issueNumber)) {
        throw new Error("GitHub created the issue but did not return its issue number.");
      }

      try {
        await addRouteIssueLabels(issueNumber as number, routeData.type, routeData.difficulty, githubToken);
      } catch (error) {
        const reason = error instanceof Error ? error.message : "Unknown error";
        onToggleSnackBar(`投稿已创建 (#${issueNumber})，但自动添加路线标签失败：${reason}`);
        return;
      }

      onToggleSnackBar(i18n.t('share_submit_confirmed'));
    } catch (error) {
      console.error("Error:", error);
      const cleanupIsSafe = !issueCreationStarted ||
        (error instanceof Error && (error as Error & { cleanupUploadedAssets?: boolean }).cleanupUploadedAssets === true);
      if (!submitted && cleanupIsSafe && githubToken && cleanupReceipts.length > 0) {
        try {
          await deleteUploadedFiles(githubToken, cleanupReceipts);
        } catch (cleanupError) {
          console.warn('Could not clean up temporary uploads after submission failed:', cleanupError);
        }
      }
      onToggleSnackBar(`${i18n.t('share_upload_failed')} ${error instanceof Error ? error.message : ''}`.trim());
    } finally {
      setIsProcessing(false);
      // Keep the user's route and edits available for retry after any upload failure.
      if (submitted) setRouteData({ ...initialRouteData });
    }
  }

  const [snackbar, setSnackbar] = useState({
    isVisible: false,
    message: '',
  });

  const onToggleSnackBar = (message) => setSnackbar({ isVisible: Boolean(message), message });

  const route = useRoute();
  useEffect(() => {
    const fetchToken = async () => {
      const token = await readData('github_access_token');
      if (token) {
        setGithubToken(token);
      }
    };

    fetchToken();
  }, [route]);

  useEffect(() => {
    if (!trackId || loadedTrackIdRef.current === trackId) return;
    let cancelled = false;
    const importSavedTrack = async () => {
      try {
        const [geojson, tracks] = await Promise.all([
          getRecordedTrackGeoJson(trackId),
          listRecordedTracks(),
        ]);
        if (cancelled) return;
        if (!geojson) {
          onToggleSnackBar(i18n.t('share_file_parse_failed'));
          return;
        }
        const meta = tracks.find((item) => item.id === trackId);
        const fixedData = validateAndFixGeoJson(geojson);
        if (!fixedData.features.some(({ geometry }) =>
          geometry.type === 'LineString' || geometry.type === 'MultiLineString')) {
          onToggleSnackBar(i18n.t('share_file_no_track'));
          return;
        }
        const baseName = meta?.title || i18n.t('hike_recording');
        const recordDate = extractRecordDate(fixedData) ?? (meta ? new Date(meta.recordedAtMs) : new Date());
        const distance = calculateDistance(fixedData);
        const recordedDuration = calculateDuration(fixedData)
          ?? (meta && meta.durationMs > 0 ? Number((meta.durationMs / 3_600_000).toFixed(2)) : null);
        const duration = recordedDuration ?? estimateDurationFromDistance(distance, null);
        const { start_point, end_point } = getStartEndPoint(fixedData);
        const sizeBytes = meta?.sizeBytes ?? new TextEncoder().encode(JSON.stringify(fixedData)).byteLength;

        loadedTrackIdRef.current = trackId;
        setRouteData({
          ...initialRouteData,
          name: baseName,
          originFileName: baseName,
          fileInfo: `Local track · ${(sizeBytes / 1000).toFixed(1)} kb`,
          date: recordDate,
          distance_km: distance > 0 ? distance : null,
          duration_hour: duration,
          durationSource: recordedDuration === null ? 'estimated' : 'recorded',
          geojsonData: fixedData,
          start_point,
          end_point,
        });
        onToggleSnackBar(i18n.t('share_track_loaded'));
      } catch (err) {
        console.warn('Could not load saved track into ShareScreen:', err);
        if (!cancelled) onToggleSnackBar(i18n.t('share_file_parse_failed'));
      }
    };
    void importSavedTrack();
    return () => { cancelled = true; };
  }, [trackId]);

  useEffect(() => () => {
    importSeqRef.current += 1;
    isImportingRef.current = false;
  }, []);

  useEffect(() => {
    if (!editDraft || Platform.OS !== 'android') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (discardDialogVisible) {
        setDiscardDialogVisible(false);
        return true;
      }
      closeEditor();
      return true;
    });
    return () => subscription.remove();
  }, [editDraft, discardDialogVisible]);

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
      <Redirector />
      {/* Responsive Header */}
      {!editDraft && <Surface style={[styles.headerContainer, { backgroundColor: theme.colors.surface }]} elevation={2}>
        <View style={[styles.headerContent, { maxWidth: contentMaxWidth }]}>
          <Appbar.Header style={{ backgroundColor: 'transparent', elevation: 0 }}>
            {routeData.geojsonData && (
              <Menu
                visible={menuVisible}
                onDismiss={closeMenu}
                anchor={<Appbar.Action icon="file-download-outline" onPress={openMenu} />}>
                <Menu.Item onPress={() => handleDownload('gpx')} title={i18n.t('share_download_gpxfile')} />
                <Menu.Item onPress={() => handleDownload('geojson')} title={i18n.t('share_download_geojsonfile')} />
                <Menu.Item onPress={() => handleDownload('kml')} title={i18n.t('share_download_kmlfile')} />
              </Menu>
            )}
            <Appbar.Action icon="github" color={githubToken ? theme.colors.primary : theme.colors.outline} accessibilityLabel={i18n.t('setting_account')} onPress={() => router.push('/app/setting')} />
          </Appbar.Header>
        </View>
      </Surface>}

      {editDraft ? (
        <ShareEditView
          draft={editDraft}
          updateDraft={updateEditDraft}
          onCancel={closeEditor}
          onSave={saveEditor}
          canSave={Boolean(editDraft.name?.trim() && editDraft.date)}
          discardVisible={discardDialogVisible}
          setDiscardVisible={setDiscardDialogVisible}
          onDiscard={() => { setDiscardDialogVisible(false); setEditDraft(null); }}
          contentMaxWidth={contentMaxWidth}
        />
      ) : <ScrollView ref={scrollViewRef} contentContainerStyle={{ alignItems: 'center', paddingBottom: 100 }}>
        <View style={{ width: '100%', maxWidth: contentMaxWidth, padding: 16 }}>
          <PageHeading eyebrow={i18n.t('share_eyebrow')} title={i18n.t('title_share')} subtitle={i18n.t('share_page_intro')} />

          {!githubToken && (
            <Surface style={[styles.sectionCard, { backgroundColor: theme.colors.secondaryContainer, marginBottom: 20 }]} elevation={0}>
              <View style={{ padding: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <IconButton icon="github" iconColor={theme.colors.onSecondaryContainer} />
                <Text variant="bodyMedium" style={{ color: theme.colors.onSecondaryContainer, fontWeight: '600', flex: 1 }}>
                  {i18n.t('share_require_github_connection')}
                </Text>
                <Button mode="contained" compact onPress={() => router.push('/app/setting')}>{i18n.t('setting_connect_btn')}</Button>
              </View>
            </Surface>
          )}

          <View onLayout={(event) => setSectionContainerY(event.nativeEvent.layout.y)}>
            {/* SECTION 1: UPLOAD */}
            <Surface style={[styles.sectionCard, { backgroundColor: theme.colors.surface, borderColor: theme.colors.outlineVariant }]} elevation={0}>
            <View style={[styles.sectionHeader, { borderBottomColor: theme.colors.outlineVariant }]}>
              <Text variant="titleMedium" style={{ fontWeight: 'bold', color: theme.colors.onSurface }}>{i18n.t('share_upload_file')}</Text>
            </View>

            <View style={styles.uploadRow}>
              <Pressable onPress={pickFile} style={styles.uploadButton} disabled={isImporting} accessibilityState={{ disabled: isImporting, busy: isImporting }}>
                <View style={[styles.uploadPlaceholder, { borderColor: theme.colors.outline, backgroundColor: theme.colors.surfaceVariant }]}>
                  {isImporting ? (
                    <View style={{ alignItems: 'center', gap: 8 }}>
                      <ActivityIndicator animating />
                      <Text variant="bodySmall" style={{ color: theme.colors.secondary }}>{i18n.t('loading')}</Text>
                    </View>
                  ) : routeData.fileInfo ? (
                    <View style={{ alignItems: 'center' }}>
                      <IconButton icon="file-check" size={40} iconColor={theme.colors.primary} style={{ margin: 0 }} />
                      <Text variant="bodyMedium" numberOfLines={1} style={{ fontWeight: 'bold', marginTop: 4 }}>{routeData.originFileName}</Text>
                      <Text variant="bodySmall" style={{ color: theme.colors.secondary }}>{i18n.t('share_file_ready')}</Text>
                    </View>
                  ) : (
                    <View style={{ alignItems: 'center' }}>
                      <IconButton icon="file-upload-outline" size={40} iconColor={theme.colors.outline} style={{ margin: 0 }} />
                      <Text variant="bodyMedium" style={{ color: theme.colors.outline, textAlign: 'center' }}>{i18n.t('share_upload_file')}</Text>
                    </View>
                  )}
                </View>
              </Pressable>

              <Pressable onPress={pickImage} disabled={isCompressingImage} style={styles.uploadButton}>
                <View style={[styles.uploadPlaceholder, { borderColor: theme.colors.outline, backgroundColor: theme.colors.surfaceVariant }]}>
                  {isCompressingImage ? (
                    <ActivityIndicator size="small" color={theme.colors.primary} />
                  ) : routeData.imgUri ? (
                    <>
                      <Image source={{ uri: routeData.imgUri }} style={styles.previewImage} contentFit="cover" />
                      {routeData.imgSizeBytes ? (
                        <View style={styles.imgSizeBadge}>
                          <Text variant="labelSmall" style={styles.imgSizeBadgeText}>
                            JPEG · {formatImageSize(routeData.imgSizeBytes)}
                          </Text>
                        </View>
                      ) : null}
                    </>
                  ) : (
                    <View style={{ alignItems: 'center' }}>
                      <IconButton icon="image-plus" size={40} iconColor={theme.colors.outline} />
                      <Text variant="bodyMedium" style={{ color: theme.colors.outline }}>{i18n.t('share_upload_img')} · {i18n.t('optional')}</Text>
                    </View>
                  )}
                </View>
              </Pressable>
            </View>
            {routeData.geojsonData && (
              <View style={{ paddingHorizontal: 16, paddingBottom: 16, gap: 8 }}>
                <Text variant="titleSmall" style={{ fontWeight: '700' }}>{i18n.t('detail_route_preview')}</Text>
                <RoutePreview geojson={routeData.geojsonData} />
              </View>
            )}
          </Surface>


          {/* SECTION 2: ROUTE INFORMATION */}
          <Surface
            onLayout={(event) => setReviewCardY(event.nativeEvent.layout.y)}
            style={[styles.sectionCard, { backgroundColor: theme.colors.surface, borderColor: theme.colors.outlineVariant }]}
            elevation={0}
          >
            <View style={[styles.sectionHeader, { borderBottomColor: theme.colors.outlineVariant }]}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text variant="titleMedium" style={{ fontWeight: 'bold', color: theme.colors.onSurface }}>{i18n.t('share_course_desc')}</Text>
                <Button mode="text" compact onPress={beginEditing} disabled={!routeData.geojsonData}>
                  {i18n.t('edit')}
                </Button>
              </View>
            </View>

            <View style={{ padding: 16 }}>
              <Text variant="titleLarge" style={{ fontWeight: 'bold', marginBottom: 16 }}>
                {routeData.name || i18n.t('share_card_no_title')}
              </Text>
              <RouteDashboard date={routeData.date} distance={routeData.distance_km} duration={routeData.duration_hour} durationEstimated={routeData.durationSource === 'estimated' && routeData.duration_hour != null} theme={theme} />
              {routeData.geojsonData && (
                <View style={{ gap: 12, marginTop: 16 }}>
                  <View style={{ gap: 8 }}>
                    <Text variant="labelLarge" style={{ color: theme.colors.onSurface }}>{i18n.t('share_course_name')} *</Text>
                    <RouteTypeButtons routeData={routeData} updateRouteData={updateRouteData} />
                  </View>
                  <View style={{ gap: 8 }}>
                    <Text variant="labelLarge" style={{ color: theme.colors.onSurface }}>{i18n.t('label_difficulty')} *</Text>
                    <RouteDifficultButtons routeData={routeData} updateRouteData={updateRouteData} />
                  </View>
                  {!routeData.name?.trim() || !routeData.date
                    ? <Text variant="bodySmall" style={{ color: theme.colors.error }}>{i18n.t('share_submit_required')}</Text>
                    : (!routeData.type || !routeData.difficulty) && <Text variant="bodySmall" style={{ color: theme.colors.error }}>{i18n.t('share_review_incomplete')}</Text>}
                </View>
              )}
              <Divider style={{ marginVertical: 16 }} />
              <Text variant="titleSmall" style={{ fontWeight: '700', marginBottom: 4, color: theme.colors.onSurface }}>
                {i18n.t('share_detailed_info')}
              </Text>
              {routeData.description ? (
                <Text variant="bodyLarge" numberOfLines={4} style={{ paddingVertical: 8 }}>{routeData.description}</Text>
              ) : (
                <Text variant="bodyLarge" style={{ color: theme.colors.outline, fontStyle: 'italic', paddingVertical: 8 }}>{i18n.t('share_card_no_desc')}</Text>
              )}
            </View>
          </Surface>
          </View>

        </View>
      </ScrollView>}

      <ProgressCircle isProcessing={isProcessing} />

      {/* Responsive FAB Container */}
      {(!editDraft && routeData.geojsonData && routeData.name) ? (
        <View pointerEvents="box-none" style={styles.fabContainer}>
          <FAB
            icon="send"
            label={githubToken ? i18n.t('share_submit') : i18n.t('share_connect_to_submit')}
            style={[styles.fab, { backgroundColor: isFabDisabled ? theme.colors.surfaceDisabled : theme.colors.primary }]}
            color={isFabDisabled ? theme.colors.onSurfaceDisabled : theme.colors.onPrimary}
            disabled={isFabDisabled}
            onPress={() => githubToken ? requestSubmit() : router.push('/app/setting')}
          />
        </View>
      ) : null}

      <Snackbar
        visible={snackbar.isVisible}
        onDismiss={() => onToggleSnackBar('')}
        wrapperStyle={{ bottom: !editDraft && routeData.geojsonData && routeData.name ? 88 : 0 }}
        action={{ label: i18n.t('confirm'), onPress: () => onToggleSnackBar('') }}
      >
        {snackbar.message}
      </Snackbar>

      <SubmitConfirmDialog isVisible={isSubmitDialogVisible} setVisible={setSubmitDialogVisible} handleSubmit={handleSubmit} />
      <CheckDialog isVisible={isCheckDialogVisible} setVisible={setCheckDialogVisible} />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  headerContainer: {
    zIndex: 1,
    // Web shadow hack if needed, but Surface handles elevation
  },
  headerContent: {
    width: '100%',
    alignSelf: 'center',
  },
  sectionCard: {
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    marginBottom: 16,
    overflow: 'hidden',
  },
  sectionHeader: {
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  uploadRow: {
    flexDirection: 'row',
    padding: 16,
    gap: 16,
  },
  uploadButton: {
    flex: 1,
    aspectRatio: 1.5,
    minHeight: 136,
  },
  uploadPlaceholder: {
    borderWidth: 1,
    borderRadius: 12,
    borderStyle: 'dashed',
    flex: 1,
    paddingHorizontal: 8,
    paddingVertical: 10,
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  previewImage: {
    width: '100%',
    height: '100%',
  },
  imgSizeBadge: {
    position: 'absolute',
    right: 8,
    bottom: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
  },
  imgSizeBadgeText: {
    color: '#FFFFFF',
  },
  fabContainer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: 100, // Touch area
    justifyContent: 'flex-end',
    alignItems: 'flex-end',
    padding: 24,
  },
  fab: {
    borderRadius: 28,
  }
});

const ProgressCircle = ({ isProcessing }) => {
  if (isProcessing) {
    return (
      <Portal>
        <View style={{ ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.6)', zIndex: 1000 }}>
          <ActivityIndicator size="large" animating={true} />
        </View>
      </Portal>
    );
  }
  return (<></>);
}


const RouteTypeButtons = ({ routeData, updateRouteData }) => {
  const types = [
    { value: 'hiking', label: i18n.t('hiking'), icon: 'hiking' },
    { value: 'walking', label: i18n.t('walking'), icon: 'walk' },
    { value: 'cycling', label: i18n.t('cycling'), icon: 'bicycle' },
  ];

  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {types.map((type) => (
        <Chip
          key={type.value}
          mode={routeData.type === type.value ? 'flat' : 'outlined'}
          selected={routeData.type === type.value}
          showSelectedOverlay
          icon={type.icon}
          onPress={() => updateRouteData('type', type.value)}
        >
          {type.label}
        </Chip>
      ))}
    </View>
  );
};

const RouteDifficultButtons = ({ routeData, updateRouteData }) => {
  const difficulties = [
    { value: 'easy', label: i18n.t('easy') },
    { value: 'normal', label: i18n.t('normal') },
    { value: 'moderate', label: i18n.t('moderate') },
    { value: 'hard', label: i18n.t('hard') },
  ];

  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {difficulties.map((diff) => (
        <Chip
          key={diff.value}
          mode={routeData.difficulty === diff.value ? 'flat' : 'outlined'}
          selected={routeData.difficulty === diff.value}
          showSelectedOverlay
          onPress={() => updateRouteData('difficulty', diff.value)}
        >
          {diff.label}
        </Chip>
      ))}
    </View>
  );
};


const formatShareDate = (date: Date | null) => date
  ? `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  : '';

const ShareEditView = ({ draft, updateDraft, onCancel, onSave, canSave, discardVisible, setDiscardVisible, onDiscard, contentMaxWidth }) => {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [dateText, setDateText] = useState(formatShareDate(draft.date));
  const [descriptionHeight, setDescriptionHeight] = useState(180);
  const isDateTextValid = !dateText || (() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateText)) return false;
    const [year, month, day] = dateText.split('-').map(Number);
    const date = new Date(year, month - 1, day);
    return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
  })();

  useEffect(() => setDateText(formatShareDate(draft.date)), [draft.date]);

  const updateDateText = (value: string) => {
    const digits = value.replace(/\D/g, '').slice(0, 8);
    const formatted = digits.length > 6
      ? `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6)}`
      : digits.length > 4 ? `${digits.slice(0, 4)}-${digits.slice(4)}` : digits;
    setDateText(formatted);
    if (!formatted) {
      updateDraft('date', null);
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(formatted)) return;
    const [year, month, day] = formatted.split('-').map(Number);
    const date = new Date(year, month - 1, day);
    if (date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day) updateDraft('date', date);
  };

  const openDatePicker = () => setShowDatePicker(true);

  const updateNumber = (key: 'distance_km' | 'duration_hour', value: string) => {
    if (/^\d*\.?\d{0,1}$/.test(value) || value === '') updateDraft(key, value);
  };

  useEffect(() => {
    if (Platform.OS !== 'web') return;

    const frame = requestAnimationFrame(() => {
      const textarea = typeof document !== 'undefined'
        ? document.getElementById('share-route-description')
        : null;
      if (textarea?.tagName !== 'TEXTAREA' || typeof textarea.scrollHeight !== 'number') return;

      const textAreaElement = textarea as HTMLTextAreaElement;
      // Let the browser recompute the intrinsic size so deleting text can shrink it.
      textAreaElement.style.height = 'auto';
      const nextHeight = draft.description
        ? Math.max(180, Math.ceil(textAreaElement.scrollHeight))
        : 180;
      textAreaElement.style.height = `${nextHeight}px`;
      setDescriptionHeight(nextHeight);
    });

    return () => cancelAnimationFrame(frame);
  }, [width, draft.description]);

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Surface style={{ backgroundColor: theme.colors.surface }} elevation={2}>
        <Appbar.Header style={{ backgroundColor: 'transparent' }}>
          <Appbar.BackAction onPress={onCancel} />
          <Appbar.Content title={i18n.t('share_edit_dialog_title')} />
        </Appbar.Header>
      </Surface>
      <View style={{ flex: 1, width: '100%', maxWidth: contentMaxWidth, alignSelf: 'center' }}>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 20, paddingBottom: 24 }} keyboardShouldPersistTaps="handled" keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}>
          <Text variant="titleMedium" style={{ fontWeight: '700', marginBottom: 16, color: theme.colors.onSurface }}>{i18n.t('share_overview_heading')}</Text>
          <TextInput style={{ marginBottom: 16 }} mode="outlined" label={`${i18n.t('share_route_name_label')} *`} value={draft.name ?? ''} maxLength={50} onChangeText={(value) => updateDraft('name', value)} />
          <TextInput style={{ marginBottom: 16 }} mode="outlined" label={`${i18n.t('share_record_date')} *`} value={dateText} placeholder="YYYY-MM-DD" onChangeText={updateDateText} right={<TextInput.Icon icon="calendar" onPress={openDatePicker} />} />
          <HelperText type="error" visible={!isDateTextValid} style={{ marginTop: -16, marginBottom: 8 }}>{i18n.t('share_invalid_date')}</HelperText>
          {showDatePicker && Platform.OS !== 'web' && <DateTimePicker value={draft.date ?? new Date()} mode="date" display="default" onChange={(_event, selectedDate) => { setShowDatePicker(false); if (selectedDate) updateDraft('date', selectedDate); }} />}
          {Platform.OS === 'web' && (
            <Portal>
              <Dialog visible={showDatePicker} onDismiss={() => setShowDatePicker(false)}>
                <Dialog.Title>{i18n.t('share_date_picker_title')}</Dialog.Title>
                <Dialog.Content>
                  <input
                    type="date"
                    aria-label={i18n.t('share_record_date')}
                    value={isDateTextValid ? dateText : ''}
                    onChange={(event) => {
                      const value = event.currentTarget.value;
                      if (!value) return;
                      updateDateText(value);
                      setShowDatePicker(false);
                    }}
                    style={{
                      display: 'block',
                      width: '100%',
                      height: 52,
                      boxSizing: 'border-box',
                      padding: '0 12px',
                      color: theme.colors.onSurface,
                      backgroundColor: theme.colors.surface,
                      border: `1px solid ${theme.colors.outline}`,
                      borderRadius: 4,
                      font: 'inherit',
                    }}
                  />
                </Dialog.Content>
                <Dialog.Actions>
                  <Button onPress={() => setShowDatePicker(false)}>{i18n.t('share_date_picker_cancel')}</Button>
                </Dialog.Actions>
              </Dialog>
            </Portal>
          )}
          <View style={{ flexDirection: width < 360 ? 'column' : 'row', gap: 8 }}>
            <TextInput style={{ flex: 1, marginBottom: 16 }} mode="outlined" keyboardType="decimal-pad" label={i18n.t('share_course_distance')} value={draft.distance_km == null ? '' : String(draft.distance_km)} onChangeText={(value) => updateNumber('distance_km', value)} right={<TextInput.Affix text="km" />} />
            <TextInput style={{ flex: 1, marginBottom: 16 }} mode="outlined" keyboardType="decimal-pad" label={i18n.t('share_course_duration')} value={draft.duration_hour == null ? '' : String(draft.duration_hour)} onChangeText={(value) => updateNumber('duration_hour', value)} right={<TextInput.Affix text="h" />} />
          </View>
          {draft.durationSource === 'estimated' && draft.duration_hour != null && <HelperText type="info" visible style={{ marginTop: -14, marginBottom: 8 }}>{i18n.t('share_duration_estimate_hint')}</HelperText>}
          <Divider style={{ marginVertical: 24 }} />
          <Text variant="titleMedium" style={{ fontWeight: '700', marginBottom: 12, color: theme.colors.onSurface }}>{i18n.t('share_detailed_info_optional')}</Text>
          <TextInput
            nativeID="share-route-description"
            mode="outlined"
            multiline
            scrollEnabled={false}
            style={{ height: descriptionHeight, textAlignVertical: 'top' }}
            placeholder={i18n.t('share_desc_placeholder')}
            value={draft.description ?? ''}
            onChangeText={(value) => updateDraft('description', value)}
            onContentSizeChange={({ nativeEvent }) => {
              if (Platform.OS !== 'web') setDescriptionHeight(Math.max(180, Math.ceil(nativeEvent.contentSize.height)));
            }}
          />
        </ScrollView>
        <Surface elevation={2} style={{ paddingHorizontal: 16, paddingTop: 12, paddingBottom: Platform.OS === 'ios' ? 24 : 12, backgroundColor: theme.colors.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.colors.outlineVariant }}>
          <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 12, width: '100%', maxWidth: 600, alignSelf: 'center' }}>
            <Button onPress={onCancel}>{i18n.t('share_cancel_edit')}</Button>
            <Button mode="contained" onPress={onSave} disabled={!isDateTextValid || !canSave}>{i18n.t('share_save_changes')}</Button>
          </View>
        </Surface>
      </View>
      <Portal>
        <Dialog visible={discardVisible} onDismiss={() => setDiscardVisible(false)}>
          <Dialog.Title>{i18n.t('share_discard_title')}</Dialog.Title>
          <Dialog.Content><Text>{i18n.t('share_discard_message')}</Text></Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setDiscardVisible(false)}>{i18n.t('share_cancel_edit')}</Button>
            <Button onPress={onDiscard}>{i18n.t('share_discard_changes')}</Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </KeyboardAvoidingView>
  );
};

const RouteDashboard = ({ date, distance, duration, durationEstimated, theme }) => {
  const { width } = useWindowDimensions();
  const isSmallScreen = width < 380;

  const styles = StyleSheet.create({
    board: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      backgroundColor: theme.colors.surfaceVariant,
      borderRadius: 12,
      padding: 16,
    },
    item: {
      alignItems: 'center',
      flex: 1,
    },
    divider: {
      width: 1,
      height: 40,
      backgroundColor: theme.colors.outlineVariant,
    },
    textStyle: {
      fontWeight: 'bold',
      fontSize: isSmallScreen ? 15 : 20,
      color: theme.colors.onSurfaceVariant,
      marginTop: 4
    },
    unitStyle: {
      fontSize: isSmallScreen ? 10 : 12,
      textTransform: 'uppercase',
      letterSpacing: isSmallScreen ? 0 : 1,
      color: theme.colors.onSurfaceVariant,
      opacity: 0.7,
      textAlign: 'center',
    },
  });

  let dateDisplay = "---";
  if (date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    dateDisplay = `${year}/${month}/${day}`;
  }

  return (
    <View style={styles.board}>
      <View style={styles.item}>
        <Text style={styles.unitStyle}>{i18n.t('share_record_date')}</Text>
        <Text style={styles.textStyle}>{dateDisplay}</Text>
      </View>
      <View style={styles.divider} />
      <View style={styles.item}>
        <Text style={styles.unitStyle}>{i18n.t('share_course_distance')}</Text>
        <Text style={styles.textStyle}>{distance ? distance : "-"} <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>km</Text></Text>
      </View>
      <View style={styles.divider} />
      <View style={styles.item}>
        <Text style={styles.unitStyle}>{durationEstimated ? i18n.t('share_duration_estimated') : i18n.t('share_course_duration')}</Text>
        <Text style={styles.textStyle}>{duration !== null && duration !== '' ? duration : "-"} <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>h</Text></Text>
      </View>
    </View>
  );
}

const SubmitConfirmDialog = ({ isVisible, setVisible, handleSubmit }) => {
  return (
    <Portal>
      <Dialog visible={isVisible} onDismiss={() => setVisible(false)}>
        <Dialog.Title>{i18n.t('share_submit_dialog_title')}</Dialog.Title>
        <Dialog.Content>
          <Text>{i18n.t('share_submit_dialog_message')}</Text>
        </Dialog.Content>
        <Dialog.Actions>
          <Button onPress={() => setVisible(false)}>{i18n.t('cancel')}</Button>
          <Button onPress={() => handleSubmit()}>{i18n.t('confirm')}</Button>
        </Dialog.Actions>
      </Dialog>
    </Portal>
  );
}

const CheckDialog = ({ isVisible, setVisible }) => {
  return (
    <Portal>
      <Dialog visible={isVisible} onDismiss={() => setVisible(false)}>
        <Dialog.Title>{i18n.t('share_filecheck_dialog_title')}</Dialog.Title>
        <Dialog.Content>
          <Text>{i18n.t('share_filecheck_dialog_message')}</Text>
        </Dialog.Content>
        <Dialog.Actions>
          <Button onPress={() => setVisible(false)}>{i18n.t('confirm')}</Button>
        </Dialog.Actions>
      </Dialog>
    </Portal>
  );
}
