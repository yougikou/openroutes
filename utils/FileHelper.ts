import { Platform } from 'react-native';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

const sanitizeFilename = (filename: string): string => {
  const cleaned = filename.replace(/[\\/]/g, '_').replace(/\.\.+/g, '.').trim();
  return cleaned || 'openroutes-export';
};

export const downloadFile = async (data: string, filename: string, mimeType: string): Promise<void> => {
  if (Platform.OS === 'web') {
    const blob = new Blob([data], { type: mimeType });
    const href = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = href;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.URL.revokeObjectURL(href);
  } else {
    const safeFilename = sanitizeFilename(filename);
    const file = new File(Paths.cache, safeFilename);
    file.create({ intermediates: true, overwrite: true });
    file.write(data);

    if (!(await Sharing.isAvailableAsync())) {
      throw new Error('File sharing is not available on this device.');
    }

    const isGpx = /\.gpx$/i.test(safeFilename) || mimeType === 'application/gpx+xml';
    await Sharing.shareAsync(file.uri, {
      mimeType,
      dialogTitle: `Download ${safeFilename}`,
      ...(isGpx && Platform.OS === 'ios' ? { UTI: 'com.topografix.gpx' } : {}),
    });
  }
};
