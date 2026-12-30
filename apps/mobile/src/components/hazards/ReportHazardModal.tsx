import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TextInput,
  TouchableOpacity,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  Alert,
  Image,
  PermissionsAndroid,
  Switch,
} from 'react-native';
import { launchCamera, launchImageLibrary } from 'react-native-image-picker';
import { useTheme } from '../../theme/ThemeContext';
import { useLanguage } from '../../i18n/LanguageContext';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { HazardCategory, HazardReport } from '@safora/shared-types';
import { ReportService } from '../../services/reportService';
import {
  reverseGeocode,
  getCurrentCoordinates,
} from '../../services/locationService';
import { useAuthStore } from '../../store/authStore';
import { navigationRef } from '../../navigation/RootNavigator';
import { OpenMapView, OpenMapViewRef } from '../map/OpenMapView';
import { HazardCategoryChips } from './HazardCategoryChips';
import { Feather } from '../common/Icon';
import { useKeyboardHeight } from '../../hooks/useKeyboardHeight';

interface ReportHazardModalProps {
  visible: boolean;
  onClose: () => void;
  coordinates: { latitude: number; longitude: number };
  onReportCreated: (report: HazardReport) => void;
}

const SAMPLE_PHOTO_PRESETS = [
  {
    name: 'Broken Streetlight',
    url: 'https://images.unsplash.com/photo-1517646287270-a5a9ca602e5c?w=600&auto=format&fit=crop&q=80',
  },
  {
    name: 'Open Trench / Pothole',
    url: 'https://images.unsplash.com/photo-1578873375969-d65261d76587?w=600&auto=format&fit=crop&q=80',
  },
  {
    name: 'Dark Trail / Alley',
    url: 'https://images.unsplash.com/photo-1509114397022-ed747cca3f65?w=600&auto=format&fit=crop&q=80',
  },
];

export const ReportHazardModal: React.FC<ReportHazardModalProps> = ({
  visible,
  onClose,
  coordinates,
  onReportCreated,
}) => {
  const { colors, isDark } = useTheme();
  const { t } = useLanguage();
  const insets = useSafeAreaInsets();
  const keyboardHeight = useKeyboardHeight();
  const { isGuest } = useAuthStore();
  const [category, setCategory] = useState<HazardCategory>('lighting');
  const [customCategoryTitle, setCustomCategoryTitle] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [severity, setSeverity] = useState(3);
  const [photoList, setPhotoList] = useState<string[]>([]);
  const [customPhotoInput, setCustomPhotoInput] = useState('');
  const [showPhotoInput, setShowPhotoInput] = useState(false);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [showReporterName, setShowReporterName] = useState(false);
  const [loading, setLoading] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const submittingRef = React.useRef(false);
  const uploadedPhotoCacheRef = React.useRef<
    Map<string, { photoUrl: string; exif: Record<string, any> | null }>
  >(new Map());

  const isSensitiveCategory = category === 'harassment';
  const effectiveShowReporterName = isSensitiveCategory
    ? false
    : showReporterName;

  React.useEffect(() => {
    if (category === 'harassment' && showReporterName) {
      setShowReporterName(false);
    }
  }, [category, showReporterName]);

  // Pin location state (defaults to live device coordinates, adjustable by user)
  const [reportLat, setReportLat] = useState(coordinates.latitude);
  const [reportLng, setReportLng] = useState(coordinates.longitude);
  const [reportAddress, setReportAddress] = useState<string>('');
  const [isEditingPin, setIsEditingPin] = useState(false);
  const [isMapInteracting, setIsMapInteracting] = useState(false);
  const [isAcquiringGps, setIsAcquiringGps] = useState(false);
  const miniMapRef = React.useRef<OpenMapViewRef | null>(null);

  React.useEffect(() => {
    if (!visible) {
      uploadedPhotoCacheRef.current.clear();
      return;
    }
    let cancelled = false;
    setReportLat(coordinates.latitude);
    setReportLng(coordinates.longitude);
    reverseGeocode(coordinates.latitude, coordinates.longitude).then(addr => {
      if (!cancelled) setReportAddress(addr);
    });
    return () => {
      cancelled = true;
    };
  }, [coordinates.latitude, coordinates.longitude, visible]);

  React.useEffect(() => {
    if (!visible) {
      uploadedPhotoCacheRef.current.clear();
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      reverseGeocode(reportLat, reportLng).then(addr => {
        if (!cancelled) setReportAddress(addr);
      });
    }, 600);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [reportLat, reportLng, visible]);

  const handleUseLiveGps = async () => {
    try {
      setIsAcquiringGps(true);
      const live = await getCurrentCoordinates();
      setReportLat(live.latitude);
      setReportLng(live.longitude);
      setReportAddress(live.areaName);
      miniMapRef.current?.recenter(live.latitude, live.longitude, 16);
    } catch {
      Alert.alert(
        'GPS Signal Unavailable',
        'Could not acquire live GPS. Please verify location permissions.',
      );
    } finally {
      setIsAcquiringGps(false);
    }
  };

  const handleTakePhoto = async () => {
    if (photoList.length >= 3) {
      Alert.alert(
        'Maximum Photos',
        'You can attach up to 3 photos per hazard report.',
      );
      return;
    }

    if (Platform.OS === 'android') {
      try {
        const granted = await PermissionsAndroid.request(
          PermissionsAndroid.PERMISSIONS.CAMERA,
          {
            title: 'Camera Permission',
            message:
              'Safora needs camera access so you can capture photo evidence of road and safety hazards.',
            buttonNeutral: 'Ask Later',
            buttonNegative: 'Cancel',
            buttonPositive: 'OK',
          },
        );
        if (granted !== PermissionsAndroid.RESULTS.GRANTED) {
          Alert.alert(
            'Camera Permission Denied',
            'Camera permission is required to capture hazard photos directly. You can also pick a photo from your gallery.',
          );
          return;
        }
      } catch (err) {
        console.warn('Camera permission request error:', err);
        Alert.alert(
          'Camera Error',
          'Could not request camera permission. You can also pick a photo from your gallery.',
        );
        return;
      }
    }

    try {
      const result = await launchCamera({
        mediaType: 'photo',
        quality: 0.8,
        saveToPhotos: false,
      });

      if (result.didCancel || !result.assets || result.assets.length === 0) {
        return;
      }

      const asset = result.assets[0];
      if (asset.uri) {
        setPhotoList(prev => [...prev.slice(0, 2), asset.uri!]);
        setShowPhotoInput(false);
      }
    } catch {
      Alert.alert('Camera Error', 'Could not open camera on device.');
    }
  };

  const handlePickGallery = async () => {
    if (photoList.length >= 3) {
      Alert.alert(
        'Maximum Photos',
        'You can attach up to 3 photos per hazard report.',
      );
      return;
    }

    try {
      const result = await launchImageLibrary({
        mediaType: 'photo',
        quality: 0.8,
      });

      if (result.didCancel || !result.assets || result.assets.length === 0) {
        return;
      }

      const asset = result.assets[0];
      if (asset.uri) {
        setPhotoList(prev => [...prev.slice(0, 2), asset.uri!]);
        setShowPhotoInput(false);
      }
    } catch {
      Alert.alert('Gallery Error', 'Could not open photo gallery.');
    }
  };

  const handleAddPresetPhoto = (url: string) => {
    if (photoList.length >= 3) {
      Alert.alert(
        'Maximum Photos',
        'You can attach up to 3 photos per hazard report.',
      );
      return;
    }
    setPhotoList(prev => [...prev.slice(0, 2), url]);
    setShowPhotoInput(false);
  };

  const handleAddCustomUrlPhoto = () => {
    const trimmedUrl = customPhotoInput.trim();
    if (!trimmedUrl) return;
    if (!/^https?:\/\//i.test(trimmedUrl)) {
      Alert.alert(
        'Invalid Image URL',
        'Please enter a valid http:// or https:// image URL.',
      );
      return;
    }
    if (photoList.length >= 3) {
      Alert.alert(
        'Maximum Photos',
        'You can attach up to 3 photos per hazard report.',
      );
      return;
    }
    setPhotoList(prev => [...prev.slice(0, 2), trimmedUrl]);
    setCustomPhotoInput('');
    setShowPhotoInput(false);
  };

  const handleRemovePhoto = (index: number) => {
    setPhotoList(prev => prev.filter((_, i) => i !== index));
  };

  const finalizeSubmit = async (
    trimmedTitle: string,
    uploadedUrls: string[],
    primaryExif?: Record<string, any> | null,
  ) => {
    const finalDescription = [
      customCategoryTitle.trim()
        ? `[Custom Hazard Type: ${customCategoryTitle.trim()}]`
        : null,
      description.trim() ? description.trim() : null,
    ]
      .filter(Boolean)
      .join('\n\n');

    const created = await ReportService.createReport({
      category,
      title: trimmedTitle,
      description: finalDescription || undefined,
      severity,
      latitude: reportLat,
      longitude: reportLng,
      photo_url: uploadedUrls[0] || undefined,
      photo_urls: uploadedUrls.length > 0 ? uploadedUrls : undefined,
      showReporterName: effectiveShowReporterName,
      is_anonymous: !effectiveShowReporterName,
      exif: primaryExif || undefined,
    });

    const isOfflineQueued = Boolean(
      created?.id != null && String(created.id).startsWith('offline-'),
    );
    Alert.alert(
      isOfflineQueued ? 'Saved Offline' : 'Hazard Reported',
      isOfflineQueued
        ? 'Saved offline — will sync when connected.'
        : 'Thank you! Your safety report & photo evidence has been added to the community radar.',
    );
    if (created) {
      onReportCreated(created);
    }
    uploadedPhotoCacheRef.current.clear();
    setTitle('');
    setCustomCategoryTitle('');
    setDescription('');
    setSeverity(3);
    setPhotoList([]);
    setShowReporterName(false);
    setCustomPhotoInput('');
    setShowPhotoInput(false);
    onClose();
  };

  const handleSubmit = async () => {
    if (submittingRef.current) return;

    if (isGuest) {
      Alert.alert(
        'Account Required to Report Hazards',
        'To maintain safety data integrity and prevent false reports, reporting community hazards requires a registered citizen account.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Sign In / Register',
            onPress: () => {
              onClose();
              if (navigationRef.isReady()) {
                navigationRef.navigate('Auth', { initialTab: 'register' });
              }
            },
          },
        ],
      );
      return;
    }

    setFormError(null);

    const trimmedTitle = title.trim();
    if (!trimmedTitle || trimmedTitle.length < 3) {
      setFormError('Please enter a descriptive hazard title (min 3 chars).');
      return;
    }

    submittingRef.current = true;
    setLoading(true);
    let keepGuardReleasedForRetry = false;
    try {
      const uploadedUrls: string[] = [];
      let primaryExif: Record<string, any> | null = null;
      let failedCount = 0;
      if (photoList.length > 0) {
        setIsUploadingPhoto(true);
        try {
          for (let i = 0; i < photoList.length; i++) {
            const uri = photoList[i];
            if (uri.startsWith('http')) {
              uploadedUrls.push(uri);
            } else if (uploadedPhotoCacheRef.current.has(uri)) {
              const cached = uploadedPhotoCacheRef.current.get(uri)!;
              uploadedUrls.push(cached.photoUrl);
              if (primaryExif === null && cached.exif) {
                primaryExif = cached.exif;
              }
            } else {
              try {
                const lowerUri = uri.toLowerCase();
                const ext = /\.png(\?|$)/.test(lowerUri)
                  ? 'png'
                  : /\.webp(\?|$)/.test(lowerUri)
                    ? 'webp'
                    : 'jpg';
                const { photoUrl, exif } = await ReportService.uploadPhotoWithExif(
                  uri,
                  `hazard_${Date.now()}_${i}.${ext}`,
                );
                uploadedPhotoCacheRef.current.set(uri, { photoUrl, exif });
                uploadedUrls.push(photoUrl);
                if (primaryExif === null && exif) {
                  primaryExif = exif;
                }
              } catch (uploadErr) {
                console.warn(
                  `[ReportHazardModal] Photo ${i + 1} upload failed:`,
                  uploadErr,
                );
                failedCount++;
              }
            }
          }
        } finally {
          setIsUploadingPhoto(false);
        }
      }

      const getSubmitErrorMessage = (err: any): string => {
        const status = err?.response?.status;
        const serverMsg = err?.response?.data?.message;
        if (
          typeof status === 'number' &&
          status >= 400 &&
          status < 500 &&
          typeof serverMsg === 'string' &&
          serverMsg.trim().length > 0
        ) {
          return serverMsg.trim();
        }
        return 'Failed to submit report. Please try again.';
      };

      if (failedCount > 0) {
        keepGuardReleasedForRetry = true;
        submittingRef.current = false;
        setLoading(false);
        const message =
          failedCount === photoList.length
            ? 'Could not upload your attached photo(s). Please check your connection and retry, or submit the report without photos.'
            : `${failedCount} of ${photoList.length} photo(s) failed to upload. Retry uploading, or submit with only the uploaded photo(s)?`;
        Alert.alert('Photo Upload Failed', message, [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Retry',
            onPress: () => {
              handleSubmit();
            },
          },
          {
            text:
              uploadedUrls.length > 0
                ? 'Submit Uploaded Only'
                : 'Submit Without Photo',
            onPress: async () => {
              if (submittingRef.current) return;
              submittingRef.current = true;
              setLoading(true);
              try {
                await finalizeSubmit(trimmedTitle, uploadedUrls, primaryExif);
              } catch (submitErr: any) {
                setFormError(getSubmitErrorMessage(submitErr));
              } finally {
                submittingRef.current = false;
                setLoading(false);
              }
            },
          },
        ]);
        return;
      }

      await finalizeSubmit(trimmedTitle, uploadedUrls, primaryExif);
    } catch (submitErr: any) {
      const status = submitErr?.response?.status;
      const serverMsg = submitErr?.response?.data?.message;
      if (
        typeof status === 'number' &&
        status >= 400 &&
        status < 500 &&
        typeof serverMsg === 'string' &&
        serverMsg.trim().length > 0
      ) {
        setFormError(serverMsg.trim());
      } else {
        setFormError('Failed to submit report. Please try again.');
      }
    } finally {
      if (!keepGuardReleasedForRetry) {
        submittingRef.current = false;
        setLoading(false);
      }
    }
  };

  const getSeverityLabel = (sev: number) => {
    switch (sev) {
      case 1:
        return '1 - Minor Nuisance';
      case 2:
        return '2 - Low Risk';
      case 3:
        return '3 - Moderate Caution';
      case 4:
        return '4 - High Risk Danger';
      case 5:
        return '5 - Critical Emergency';
      default:
        return `${sev}`;
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={() => {
        if (!loading) onClose();
      }}
    >
      <KeyboardAvoidingView
        style={[
          styles.modalOverlay,
          { paddingBottom: Platform.OS === 'android' ? keyboardHeight : 0 },
        ]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View
          style={[
            styles.modalContent,
            {
              backgroundColor: colors.backgroundCard,
              borderColor: colors.border,
            },
          ]}
        >
          {/* Header */}
          <View style={[styles.header, { borderBottomColor: colors.border }]}>
            <View>
              <Text style={[styles.title, { color: colors.textPrimary }]}>
                Report Street Hazard
              </Text>
              <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
                Pin dangerous roads, broken lights, or isolated trails
              </Text>
            </View>
            <TouchableOpacity
              onPress={onClose}
              disabled={loading}
              style={[styles.closeBtn, loading && { opacity: 0.4 }]}
            >
              <Feather name="x" size={20} color={colors.textMuted} />
            </TouchableOpacity>
          </View>

          <ScrollView
            contentContainerStyle={[styles.form, { paddingBottom: 24 }]}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            scrollEnabled={!isMapInteracting}
          >
            {/* Early Guest Mode Guard */}
            {isGuest ? (
              <View style={styles.guestGuardBox}>
                <Feather
                  name="lock"
                  size={22}
                  color="#F59E0B"
                  style={{ marginBottom: 6 }}
                />
                <Text
                  style={[
                    styles.guestGuardTitle,
                    { color: colors.textPrimary },
                  ]}
                >
                  Citizen Account Required
                </Text>
                <Text
                  style={[
                    styles.guestGuardDesc,
                    { color: colors.textSecondary },
                  ]}
                >
                  To maintain safety radar integrity and prevent fake reports,
                  reporting community street hazards requires a registered
                  citizen account.
                </Text>
                <TouchableOpacity
                  style={[
                    styles.guestActionBtn,
                    { backgroundColor: colors.primary },
                  ]}
                  onPress={() => {
                    onClose();
                    if (navigationRef.isReady()) {
                      navigationRef.navigate('Auth', {
                        initialTab: 'register',
                      });
                    }
                  }}
                  activeOpacity={0.8}
                >
                  <Text style={styles.guestActionBtnText}>
                    Sign In / Register Account →
                  </Text>
                </TouchableOpacity>
              </View>
            ) : (
              <>
                {formError && (
                  <View
                    style={[
                      styles.errorBox,
                      { flexDirection: 'row', alignItems: 'center' },
                    ]}
                  >
                    <Feather
                      name="alert-triangle"
                      size={14}
                      color="#EF4444"
                      style={{ marginRight: 6 }}
                    />
                    <Text style={styles.errorText}>{formError}</Text>
                  </View>
                )}

                {/* Category Selector */}
                <HazardCategoryChips
                  category={category}
                  onSelectCategory={setCategory}
                  customCategoryTitle={customCategoryTitle}
                  onChangeCustomCategoryTitle={setCustomCategoryTitle}
                />

                {/* Location Pin with Interactive Mini Map (No typing numbers) */}
                <View style={styles.group}>
                  <View style={styles.locationHeaderRow}>
                    <Text style={[styles.label, { color: colors.textPrimary }]}>
                      Hazard Pin Location
                    </Text>
                    <TouchableOpacity
                      onPress={() => setIsEditingPin(!isEditingPin)}
                      style={styles.adjustPinBtn}
                      activeOpacity={0.8}
                    >
                      <View
                        style={{ flexDirection: 'row', alignItems: 'center' }}
                      >
                        {isEditingPin ? (
                          <Feather
                            name="check"
                            size={13}
                            color="#38BDF8"
                            style={{ marginRight: 4 }}
                          />
                        ) : (
                          <Feather
                            name="map-pin"
                            size={13}
                            color="#38BDF8"
                            style={{ marginRight: 4 }}
                          />
                        )}
                        <Text style={styles.adjustPinBtnText}>
                          {isEditingPin
                            ? 'Done Adjusting'
                            : 'Adjust Pin on Map'}
                        </Text>
                      </View>
                    </TouchableOpacity>
                  </View>

                  <View
                    style={[
                      styles.locationCard,
                      {
                        backgroundColor: colors.backgroundInput,
                        borderColor: isEditingPin
                          ? colors.primary
                          : colors.border,
                      },
                    ]}
                  >
                    <Feather
                      name="map-pin"
                      size={16}
                      color="#EF4444"
                      style={{ marginRight: 10 }}
                    />
                    <View style={{ flex: 1 }}>
                      <Text
                        style={[
                          styles.locationCoordsText,
                          {
                            color: colors.textPrimary,
                            fontWeight: '800',
                            fontSize: 13,
                          },
                        ]}
                        numberOfLines={2}
                      >
                        {reportAddress || 'Resolving street address...'}
                      </Text>
                      <Text
                        style={[
                          styles.locationHelpText,
                          {
                            color: colors.textMuted,
                            fontSize: 11,
                            marginTop: 2,
                          },
                        ]}
                      >
                        GPS Pin: {reportLat.toFixed(5)}, {reportLng.toFixed(5)}
                      </Text>
                    </View>
                  </View>

                  {/* Interactive Map Pin Adjuster */}
                  {isEditingPin && (
                    <View
                      style={[
                        styles.miniMapWrapper,
                        {
                          backgroundColor: isDark
                            ? 'rgba(0, 0, 0, 0.35)'
                            : colors.surfaceElevated,
                          borderColor: colors.border,
                        },
                      ]}
                    >
                      <View style={styles.miniMapHeaderRow}>
                        <Text
                          style={[
                            styles.miniMapHelp,
                            { color: colors.textSecondary },
                          ]}
                        >
                          Drag or tap to position hazard pin precisely:
                        </Text>
                      </View>

                      <View
                        style={[
                          styles.miniMapBox,
                          { borderColor: colors.border },
                        ]}
                        onTouchStart={() => setIsMapInteracting(true)}
                        onTouchEnd={() => setIsMapInteracting(false)}
                        onTouchCancel={() => setIsMapInteracting(false)}
                      >
                        <OpenMapView
                          ref={miniMapRef}
                          center={{ latitude: reportLat, longitude: reportLng }}
                          zoom={16}
                          isDark={isDark}
                          showLayerSwitcher={false}
                          markers={[
                            {
                              id: 'hazard-pin',
                              latitude: reportLat,
                              longitude: reportLng,
                              title: 'Hazard Pin',
                              color: '#EF4444',
                            },
                          ]}
                          onMapPress={c => {
                            setReportLat(c.latitude);
                            setReportLng(c.longitude);
                          }}
                          style={styles.miniMap}
                        />

                        {/* Floating Zoom Controls for effortless zooming */}
                        <View style={styles.zoomButtonsColumn}>
                          <TouchableOpacity
                            style={[
                              styles.mapControlBtn,
                              {
                                backgroundColor: isDark
                                  ? 'rgba(15, 23, 42, 0.92)'
                                  : 'rgba(255, 255, 255, 0.95)',
                                borderColor: colors.border,
                              },
                            ]}
                            onPress={() => miniMapRef.current?.zoomIn()}
                            activeOpacity={0.8}
                          >
                            <Text
                              style={[
                                styles.mapControlBtnText,
                                { color: colors.textPrimary },
                              ]}
                            >
                              +
                            </Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={[
                              styles.mapControlBtn,
                              {
                                backgroundColor: isDark
                                  ? 'rgba(15, 23, 42, 0.92)'
                                  : 'rgba(255, 255, 255, 0.95)',
                                borderColor: colors.border,
                              },
                            ]}
                            onPress={() => miniMapRef.current?.zoomOut()}
                            activeOpacity={0.8}
                          >
                            <Text
                              style={[
                                styles.mapControlBtnText,
                                { color: colors.textPrimary },
                              ]}
                            >
                              −
                            </Text>
                          </TouchableOpacity>
                        </View>
                      </View>

                      {/* Map Action Buttons: Real Live GPS acquisition & Done confirmation */}
                      <View style={styles.miniMapActionsRow}>
                        <TouchableOpacity
                          style={[
                            styles.resetGpsBtn,
                            {
                              borderColor: colors.brandEmerald,
                              backgroundColor: 'rgba(16, 185, 129, 0.12)',
                            },
                          ]}
                          onPress={handleUseLiveGps}
                          disabled={isAcquiringGps}
                          activeOpacity={0.8}
                        >
                          {isAcquiringGps ? (
                            <ActivityIndicator
                              size="small"
                              color={colors.brandEmerald}
                            />
                          ) : (
                            <View
                              style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                              }}
                            >
                              <Feather
                                name="crosshair"
                                size={13}
                                color={colors.brandEmerald}
                                style={{ marginRight: 4 }}
                              />
                              <Text
                                style={[
                                  styles.resetGpsText,
                                  { color: colors.brandEmerald },
                                ]}
                              >
                                Use My Live GPS
                              </Text>
                            </View>
                          )}
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[
                            styles.confirmPinBtn,
                            { backgroundColor: colors.primary },
                          ]}
                          onPress={() => setIsEditingPin(false)}
                          activeOpacity={0.8}
                        >
                          <View
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                            }}
                          >
                            <Feather
                              name="check"
                              size={13}
                              color="#FFFFFF"
                              style={{ marginRight: 4 }}
                            />
                            <Text style={styles.confirmPinBtnText}>
                              Confirm Pin
                            </Text>
                          </View>
                        </TouchableOpacity>
                      </View>
                    </View>
                  )}
                </View>

                {/* Title Input */}
                <View style={styles.group}>
                  <Text style={[styles.label, { color: colors.textPrimary }]}>
                    Hazard Title <Text style={styles.req}>*</Text>
                  </Text>
                  <TextInput
                    style={[
                      styles.input,
                      {
                        backgroundColor: colors.backgroundInput,
                        borderColor: colors.border,
                        color: colors.textPrimary,
                      },
                    ]}
                    placeholder="e.g., Unlit Canal Path Behind Hostel"
                    placeholderTextColor={colors.textMuted}
                    value={title}
                    onChangeText={setTitle}
                  />
                </View>

                {/* Severity Rating */}
                <View style={styles.group}>
                  <View style={styles.labelRow}>
                    <Text style={[styles.label, { color: colors.textPrimary }]}>
                      Danger Severity Rating
                    </Text>
                    <Text
                      style={[
                        styles.sevIndicator,
                        {
                          color:
                            severity >= 4
                              ? '#EF4444'
                              : severity === 3
                                ? '#F59E0B'
                                : '#38BDF8',
                        },
                      ]}
                    >
                      {getSeverityLabel(severity)}
                    </Text>
                  </View>

                  <View style={styles.sevButtonsRow}>
                    {[1, 2, 3, 4, 5].map(num => (
                      <TouchableOpacity
                        key={num}
                        style={[
                          styles.sevButton,
                          {
                            backgroundColor:
                              severity === num
                                ? num >= 4
                                  ? '#EF4444'
                                  : num === 3
                                    ? '#F59E0B'
                                    : '#38BDF8'
                                : colors.backgroundInput,
                            borderColor:
                              severity === num ? '#FFFFFF' : colors.border,
                          },
                        ]}
                        onPress={() => setSeverity(num)}
                      >
                        <Text
                          style={[
                            styles.sevButtonText,
                            {
                              color:
                                severity === num
                                  ? '#FFFFFF'
                                  : colors.textSecondary,
                            },
                          ]}
                        >
                          {num}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>

                {/* Photo Proof Evidence (Up to 3 Photos) */}
                <View style={styles.group}>
                  <View style={styles.labelRow}>
                    <Text style={[styles.label, { color: colors.textPrimary }]}>
                      Photo Proof Evidence{' '}
                      <Text style={styles.opt}>
                        ({photoList.length}/3 photos)
                      </Text>
                    </Text>
                  </View>

                  {/* Horizontal Photo Thumbnails Strip */}
                  {photoList.length > 0 && (
                    <View style={styles.photosStrip}>
                      {photoList.map((url, idx) => (
                        <View
                          key={`${url}-${idx}`}
                          style={styles.photoThumbCard}
                        >
                          <Image
                            source={{ uri: url }}
                            style={styles.photoThumbImage}
                          />
                          <TouchableOpacity
                            onPress={() => handleRemovePhoto(idx)}
                            style={styles.photoThumbRemoveBtn}
                            activeOpacity={0.8}
                          >
                            <Feather name="x" size={14} color="#FFFFFF" />
                          </TouchableOpacity>
                        </View>
                      ))}
                    </View>
                  )}

                  {/* Add Photo Button (If under 3 photos) */}
                  {photoList.length < 3 && (
                    <View style={styles.photoPresetRow}>
                      <TouchableOpacity
                        style={[
                          styles.addPhotoBtn,
                          {
                            backgroundColor: colors.backgroundInput,
                            borderColor: colors.border,
                          },
                        ]}
                        onPress={() => setShowPhotoInput(!showPhotoInput)}
                      >
                        <Feather
                          name="camera"
                          size={16}
                          color="#38BDF8"
                          style={{ marginRight: 6 }}
                        />
                        <Text
                          style={[
                            styles.addPhotoBtnText,
                            { color: colors.textPrimary },
                          ]}
                        >
                          {showPhotoInput
                            ? 'Cancel Photo Picker'
                            : `+ Attach Photo Proof (${photoList.length}/3)`}
                        </Text>
                      </TouchableOpacity>

                      {showPhotoInput && (
                        <View
                          style={[
                            styles.presetOptionsBox,
                            {
                              backgroundColor: isDark
                                ? 'rgba(255, 255, 255, 0.03)'
                                : colors.surfaceElevated,
                              borderColor: colors.border,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.presetTitle,
                              { color: colors.textSecondary },
                            ]}
                          >
                            Capture or upload photo:
                          </Text>

                          {isUploadingPhoto ? (
                            <View
                              style={{
                                paddingVertical: 12,
                                alignItems: 'center',
                                gap: 6,
                              }}
                            >
                              <ActivityIndicator
                                size="small"
                                color={colors.primary}
                              />
                              <Text
                                style={{
                                  fontSize: 12,
                                  color: colors.textSecondary,
                                }}
                              >
                                Uploading evidence to cloud storage...
                              </Text>
                            </View>
                          ) : (
                            <View
                              style={{
                                flexDirection: 'row',
                                gap: 10,
                                marginBottom: 12,
                              }}
                            >
                              <TouchableOpacity
                                style={[
                                  styles.pickerActionBtn,
                                  {
                                    backgroundColor: colors.backgroundCard,
                                    borderColor: colors.border,
                                  },
                                ]}
                                onPress={handleTakePhoto}
                              >
                                <Feather
                                  name="camera"
                                  size={20}
                                  color="#38BDF8"
                                  style={{ marginBottom: 4 }}
                                />
                                <Text
                                  style={[
                                    styles.pickerActionText,
                                    { color: colors.textPrimary },
                                  ]}
                                >
                                  Take Photo
                                </Text>
                              </TouchableOpacity>

                              <TouchableOpacity
                                style={[
                                  styles.pickerActionBtn,
                                  {
                                    backgroundColor: colors.backgroundCard,
                                    borderColor: colors.border,
                                  },
                                ]}
                                onPress={handlePickGallery}
                              >
                                <Feather
                                  name="image"
                                  size={20}
                                  color="#38BDF8"
                                  style={{ marginBottom: 4 }}
                                />
                                <Text
                                  style={[
                                    styles.pickerActionText,
                                    { color: colors.textPrimary },
                                  ]}
                                >
                                  Choose Gallery
                                </Text>
                              </TouchableOpacity>
                            </View>
                          )}

                          {__DEV__ && (
                            <>
                              <Text
                                style={[
                                  styles.presetTitle,
                                  { color: colors.textSecondary, marginTop: 4 },
                                ]}
                              >
                                Or choose quick preset proof (DEV only):
                              </Text>
                              <View style={styles.presetChipsRow}>
                                {SAMPLE_PHOTO_PRESETS.map(preset => (
                                  <TouchableOpacity
                                    key={preset.name}
                                    style={[
                                      styles.presetChip,
                                      {
                                        backgroundColor: colors.backgroundCard,
                                        borderColor: colors.border,
                                      },
                                    ]}
                                    onPress={() =>
                                      handleAddPresetPhoto(preset.url)
                                    }
                                  >
                                    <Text
                                      style={[
                                        styles.presetChipText,
                                        { color: colors.primary },
                                      ]}
                                    >
                                      {preset.name}
                                    </Text>
                                  </TouchableOpacity>
                                ))}
                              </View>
                            </>
                          )}

                          <View style={styles.customUrlRow}>
                            <TextInput
                              style={[
                                styles.input,
                                {
                                  flex: 1,
                                  backgroundColor: colors.backgroundCard,
                                  borderColor: colors.border,
                                  color: colors.textPrimary,
                                },
                              ]}
                              placeholder="Or paste image URL..."
                              placeholderTextColor={colors.textMuted}
                              value={customPhotoInput}
                              onChangeText={setCustomPhotoInput}
                            />
                            <TouchableOpacity
                              style={[
                                styles.applyUrlBtn,
                                { backgroundColor: colors.primary },
                              ]}
                              onPress={handleAddCustomUrlPhoto}
                            >
                              <Text style={styles.applyUrlText}>Attach</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      )}
                    </View>
                  )}
                </View>

                {/* Description */}
                <View style={styles.group}>
                  <Text style={[styles.label, { color: colors.textPrimary }]}>
                    Additional Details{' '}
                    <Text style={styles.opt}>(Optional)</Text>
                  </Text>
                  <TextInput
                    style={[
                      styles.input,
                      styles.textArea,
                      {
                        backgroundColor: colors.backgroundInput,
                        borderColor: colors.border,
                        color: colors.textPrimary,
                      },
                    ]}
                    placeholder="Describe landmark or specific danger points..."
                    placeholderTextColor={colors.textMuted}
                    multiline
                    numberOfLines={3}
                    textAlignVertical="top"
                    value={description}
                    onChangeText={setDescription}
                  />
                </View>

                {/* Reporter Name Visibility Switch (anonymous by default) */}
                <View
                  style={[
                    styles.anonSwitchCard,
                    {
                      backgroundColor: colors.backgroundInput,
                      borderColor: colors.border,
                      opacity: isSensitiveCategory ? 0.72 : 1,
                    },
                  ]}
                >
                  <View style={{ flex: 1, marginRight: 12 }}>
                    <View
                      style={{ flexDirection: 'row', alignItems: 'center' }}
                    >
                      <Feather
                        name={effectiveShowReporterName ? 'user' : 'eye-off'}
                        size={14}
                        color={
                          effectiveShowReporterName
                            ? colors.primary
                            : '#94A3B8'
                        }
                        style={{ marginRight: 6 }}
                      />
                      <Text
                        style={[
                          styles.anonTitle,
                          { color: colors.textPrimary },
                        ]}
                      >
                        {t('report_show_name_label')}
                      </Text>
                    </View>
                    <Text
                      style={[styles.anonDesc, { color: colors.textSecondary }]}
                    >
                      {isSensitiveCategory
                        ? t('report_sensitive_anon_hint')
                        : t('report_show_name_hint')}
                    </Text>
                  </View>
                  <Switch
                    value={effectiveShowReporterName}
                    onValueChange={val => {
                      if (!isSensitiveCategory) {
                        setShowReporterName(val);
                      }
                    }}
                    disabled={isSensitiveCategory}
                    accessibilityLabel={t('report_show_name_label')}
                    trackColor={{ false: '#334155', true: colors.primary }}
                    thumbColor="#FFFFFF"
                  />
                </View>
              </>
            )}
          </ScrollView>

          {/* Footer */}
          <View
            style={[
              styles.footer,
              {
                borderTopColor: colors.border,
                paddingBottom:
                  keyboardHeight > 0 ? 12 : Math.max(insets.bottom, 16) + 8,
              },
            ]}
          >
            <TouchableOpacity
              style={[
                styles.cancelBtn,
                {
                  backgroundColor: colors.backgroundInput,
                  borderColor: colors.border,
                },
              ]}
              onPress={onClose}
              disabled={loading}
            >
              <Text
                style={[styles.cancelBtnText, { color: colors.textSecondary }]}
              >
                {isGuest ? 'Close' : 'Cancel'}
              </Text>
            </TouchableOpacity>

            {!isGuest && (
              <TouchableOpacity
                style={[
                  styles.submitBtn,
                  { backgroundColor: colors.primary },
                  loading && styles.btnDisabled,
                ]}
                onPress={handleSubmit}
                disabled={loading}
                activeOpacity={0.85}
              >
                {loading ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.submitBtnText}>Submit Hazard Pin</Text>
                )}
              </TouchableOpacity>
            )}
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    maxHeight: '92%',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    borderBottomWidth: 0,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 18,
    borderBottomWidth: 1,
  },
  title: { fontSize: 18, fontWeight: '800' },
  subtitle: { fontSize: 11, marginTop: 2 },
  closeBtn: { padding: 4 },
  closeText: { fontSize: 18, fontWeight: '700' },
  form: { padding: 20, gap: 16 },
  errorBox: {
    backgroundColor: 'rgba(239, 68, 68, 0.1)',
    borderWidth: 1,
    borderColor: '#EF4444',
    padding: 12,
    borderRadius: 10,
  },
  errorText: { color: '#EF4444', fontSize: 12, fontWeight: '600', flex: 1 },
  group: { gap: 8 },
  labelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  label: { fontSize: 13, fontWeight: '700' },
  req: { color: '#EF4444' },
  opt: { fontSize: 11, fontWeight: '400', opacity: 0.6 },
  categoryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  categoryCard: {
    width: '31%',
    paddingVertical: 12,
    paddingHorizontal: 6,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  categoryIcon: { fontSize: 20 },
  categoryLabel: { fontSize: 10, fontWeight: '700', textAlign: 'center' },
  locationHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  adjustPinBtn: {
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: 'rgba(56, 189, 248, 0.12)',
  },
  adjustPinBtnText: {
    color: '#38BDF8',
    fontSize: 11,
    fontWeight: '700',
  },
  locationCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    gap: 10,
  },
  locationIcon: { fontSize: 18 },
  locationCoordsText: {
    fontSize: 12,
    fontWeight: '700',
  },
  locationHelpText: {
    fontSize: 10,
    marginTop: 2,
  },
  miniMapWrapper: {
    marginTop: 8,
    borderRadius: 16,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.15)',
    padding: 12,
    backgroundColor: 'rgba(0, 0, 0, 0.35)',
  },
  miniMapHeaderRow: {
    marginBottom: 8,
  },
  miniMapHelp: {
    fontSize: 11,
    fontWeight: '700',
  },
  miniMapBox: {
    height: 250,
    borderRadius: 14,
    overflow: 'hidden',
    borderWidth: 1.5,
    position: 'relative',
  },
  miniMap: {
    width: '100%',
    height: '100%',
  },
  zoomButtonsColumn: {
    position: 'absolute',
    top: 10,
    right: 10,
    gap: 6,
    zIndex: 10,
  },
  mapControlBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 4,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
  },
  mapControlBtnText: {
    fontSize: 18,
    fontWeight: '900',
    lineHeight: 20,
  },
  miniMapActionsRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
    alignItems: 'center',
  },
  resetGpsBtn: {
    flex: 1,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 42,
  },
  resetGpsText: {
    fontSize: 11,
    fontWeight: '800',
  },
  confirmPinBtn: {
    flex: 1,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 42,
  },
  confirmPinBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 13,
  },
  textArea: { minHeight: 70 },
  sevIndicator: { fontSize: 11, fontWeight: '800' },
  sevButtonsRow: { flexDirection: 'row', gap: 8 },
  sevButton: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sevButtonText: { fontSize: 13, fontWeight: '800' },

  // Multi-Photo Styles
  photosStrip: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 4,
  },
  photoThumbCard: {
    position: 'relative',
    width: 76,
    height: 76,
    borderRadius: 12,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.15)',
  },
  photoThumbImage: {
    width: '100%',
    height: '100%',
  },
  photoThumbRemoveBtn: {
    position: 'absolute',
    top: 4,
    right: 4,
    backgroundColor: 'rgba(239, 68, 68, 0.9)',
    borderRadius: 10,
    width: 20,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoThumbRemoveText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
  },
  photoPresetRow: { gap: 10 },
  addPhotoBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: 'dashed',
    gap: 8,
  },
  addPhotoBtnIcon: { fontSize: 16 },
  addPhotoBtnText: { fontSize: 12, fontWeight: '700' },
  presetOptionsBox: {
    padding: 12,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.03)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    gap: 10,
  },
  presetTitle: { fontSize: 11, fontWeight: '600' },
  pickerActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    gap: 6,
  },
  pickerActionIcon: { fontSize: 16 },
  pickerActionText: { fontSize: 12, fontWeight: '700' },
  presetChipsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  presetChip: {
    borderWidth: 1,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
  },
  presetChipText: { fontSize: 11, fontWeight: '700' },
  customUrlRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
  applyUrlBtn: {
    paddingHorizontal: 14,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  applyUrlText: { color: '#FFFFFF', fontWeight: '800', fontSize: 11 },

  // Anonymous Switch Card
  anonSwitchCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    marginTop: 4,
  },
  anonTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  anonDesc: {
    fontSize: 11,
    marginTop: 2,
    lineHeight: 15,
  },

  // Early Guest Mode Guard Box
  guestGuardBox: {
    paddingVertical: 30,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  guestGuardIcon: {
    fontSize: 40,
    marginBottom: 12,
  },
  guestGuardTitle: {
    fontSize: 17,
    fontWeight: '800',
    marginBottom: 8,
    textAlign: 'center',
  },
  guestGuardDesc: {
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19,
    marginBottom: 24,
  },
  guestActionBtn: {
    paddingVertical: 12,
    paddingHorizontal: 22,
    borderRadius: 14,
    alignItems: 'center',
  },
  guestActionBtnText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 13,
  },

  footer: {
    flexDirection: 'row',
    gap: 12,
    padding: 20,
    borderTopWidth: 1,
  },
  cancelBtn: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
  },
  cancelBtnText: { fontWeight: '700', fontSize: 13 },
  submitBtn: {
    flex: 2,
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
  },
  submitBtnText: { color: '#FFFFFF', fontWeight: '800', fontSize: 13 },
  btnDisabled: { opacity: 0.6 },
});

export default ReportHazardModal;
