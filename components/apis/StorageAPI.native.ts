import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';

const SECURE_KEYS = new Set(['github_access_token']);

export const storeData = async (key: string, value: string): Promise<void> => {
  try {
    if (SECURE_KEYS.has(key)) {
      await SecureStore.setItemAsync(key, value);
      await AsyncStorage.removeItem(key);
      return;
    }
    await AsyncStorage.setItem(key, value);
  } catch (error) {
    console.error('Error storing the data', error);
  }
};

export const readData = async (key: string): Promise<string | null> => {
  try {
    if (SECURE_KEYS.has(key)) {
      const secureValue = await SecureStore.getItemAsync(key);
      if (secureValue !== null) return secureValue;

      const legacyValue = await AsyncStorage.getItem(key);
      if (legacyValue !== null) {
        await SecureStore.setItemAsync(key, legacyValue);
        await AsyncStorage.removeItem(key);
      }
      return legacyValue;
    }

    return await AsyncStorage.getItem(key);
  } catch (error) {
    console.error('Error reading the data', error);
    return null;
  }
};

export const deleteData = async (key: string): Promise<void> => {
  if (SECURE_KEYS.has(key)) {
    try {
      await SecureStore.deleteItemAsync(key);
    } catch (error) {
      console.error('Error deleting the secure data', error);
    }
  }

  try {
    await AsyncStorage.removeItem(key);
  } catch (error) {
    console.error('Error deleting the data', error);
  }
};
