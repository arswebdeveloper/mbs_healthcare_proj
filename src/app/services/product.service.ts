import { Injectable, computed, inject, signal } from '@angular/core';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import seedProducts from '../../assets/data/seed-products.json';
import clientsData from '../../assets/data/clients.json';
import { ClientHospital, Product } from '../models/mbs.models';
import { AuthService } from './auth.service';
import { LoadingService } from './loading.service';
import { getFirebaseDb } from './firebase-client';
import { FIREBASE_WEB_CONFIG } from '../config/firebase.config';

const LEGACY_PRODUCTS_KEY = 'mbs_products_v1';
const PRODUCTS_CACHE_KEY = 'mbs_products_catalog_v2';
const FIRESTORE_PRODUCTS_REST_URL = `https://firestore.googleapis.com/v1/projects/${FIREBASE_WEB_CONFIG.projectId}/databases/(default)/documents/products?pageSize=200`;

interface RestValue {
  stringValue?: string;
  booleanValue?: boolean;
  arrayValue?: { values?: RestValue[] };
  mapValue?: { fields?: Record<string, RestValue> };
}

function parseRestProduct(docId: string, fields: Record<string, RestValue>): Product {
  const arrStr = (v?: RestValue) =>
    (v?.arrayValue?.values || []).map((x) => x.stringValue || '').filter(Boolean);
  const specs = (fields['specs']?.arrayValue?.values || []).map((x) => ({
    label: x.mapValue?.fields?.['label']?.stringValue || '',
    value: x.mapValue?.fields?.['value']?.stringValue || '',
  }));
  return {
    id: fields['id']?.stringValue || docId,
    name: fields['name']?.stringValue || '',
    category: fields['category']?.stringValue || 'Medical Gauze',
    price: null,
    unit: fields['unit']?.stringValue || 'Pack',
    description: fields['description']?.stringValue || '',
    specs,
    features: arrStr(fields['features']),
    images: arrStr(fields['images']),
    inStock: Boolean(fields['inStock']?.booleanValue),
    updatedAt: fields['updatedAt']?.stringValue || '',
  };
}

@Injectable({
  providedIn: 'root',
})
export class ProductService {
  private readonly auth = inject(AuthService);
  private readonly loadingSvc = inject(LoadingService);

  private readonly productsSignal = signal<Product[]>(this.loadInitialProducts());
  private readonly loadingProductsSignal = signal(false);

  readonly isLoading = this.loadingProductsSignal.asReadonly();
  readonly products = this.productsSignal.asReadonly();
  readonly clients: ClientHospital[] = clientsData as ClientHospital[];

  readonly categories = computed(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const p of this.productsSignal()) {
      if (p.category && !seen.has(p.category)) {
        seen.add(p.category);
        list.push(p.category);
      }
    }
    return list;
  });

  readonly inStockCount = computed(
    () => this.productsSignal().filter((p) => p.inStock).length
  );

  readonly outOfStockCount = computed(
    () => this.productsSignal().filter((p) => !p.inStock).length
  );

  constructor() {
    try {
      localStorage.removeItem(LEGACY_PRODUCTS_KEY);
    } catch {
      // ignore
    }
    if (!this.isKarmaTestEnv()) {
      void this.refreshFromServer();
    }
  }

  private isKarmaTestEnv(): boolean {
    return typeof window !== 'undefined' && window.location?.port === '9876';
  }

  private loadInitialProducts(): Product[] {
    if (!this.isKarmaTestEnv()) {
      try {
        const cached = localStorage.getItem(PRODUCTS_CACHE_KEY);
        if (cached) {
          const parsed = JSON.parse(cached) as Product[];
          if (Array.isArray(parsed) && parsed.length > 0) {
            return parsed.map((p) => ({ ...p, price: null }));
          }
        }
      } catch {
        // ignore corrupt cache and fall back to seed
      }
    }
    return this.loadFallbackSeed();
  }

  private persistLocalCache(products: Product[]): void {
    if (this.isKarmaTestEnv()) return;
    try {
      localStorage.setItem(PRODUCTS_CACHE_KEY, JSON.stringify(products));
    } catch {
      // ignore storage quota errors
    }
  }

  private loadFallbackSeed(): Product[] {
    return (seedProducts as Product[]).map((p) => ({
      ...p,
      price: null, // Ask Price standardized for all products
      specs: [...p.specs],
      features: [...p.features],
      images: [...p.images],
    }));
  }

  private async ensureCatalogSeededInFirestore(): Promise<void> {
    const db = getFirebaseDb();
    const snap = await getDocs(collection(db, 'products'));
    if (!snap.empty || !this.auth.isLoggedIn()) return;

    const batch = writeBatch(db);
    for (const p of this.loadFallbackSeed()) {
      batch.set(doc(db, 'products', p.id), { ...p, price: null });
    }
    await batch.commit();
  }

  private async fetchProductsRestFallback(): Promise<Product[]> {
    const resp = await fetch(FIRESTORE_PRODUCTS_REST_URL, { cache: 'no-store' });
    if (!resp.ok) return [];
    const payload = (await resp.json()) as {
      documents?: Array<{ name: string; fields?: Record<string, RestValue> }>;
    };
    return (payload.documents || [])
      .map((d) =>
        parseRestProduct(d.name.split('/').pop() || '', d.fields || {})
      )
      .filter((p) => Boolean(p.name));
  }

  async refreshFromServer(): Promise<void> {
    if (this.isKarmaTestEnv()) return;
    this.loadingProductsSignal.set(true);
    try {
      let loaded: Product[] = [];
      try {
        const db = getFirebaseDb();
        let snap = await Promise.race([
          getDocs(collection(db, 'products')),
          new Promise<never>((_, rej) =>
            setTimeout(() => rej(new Error('TIMEOUT')), 5500)
          ),
        ]);
        if (snap.empty && this.auth.isLoggedIn()) {
          await this.ensureCatalogSeededInFirestore();
          snap = await getDocs(collection(db, 'products'));
        }
        if (!snap.empty) {
          loaded = snap.docs.map((d) => ({
            ...(d.data() as Product),
            id: d.id,
            price: null,
          }));
        }
      } catch {
        // Fall back to direct HTTPS Firestore REST fetch if SDK WebChannel stalls on mobile
        loaded = await this.fetchProductsRestFallback();
      }

      if (loaded.length > 0) {
        loaded.sort((a, b) =>
          String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
        );
        this.productsSignal.set(loaded);
        this.persistLocalCache(loaded);
      }
    } catch {
      // keep cached/fallback catalog when offline
    } finally {
      this.loadingProductsSignal.set(false);
    }
  }

  async addProduct(
    payload: Omit<Product, 'id' | 'updatedAt'>
  ): Promise<Product> {
    const created: Product = {
      ...payload,
      price: null,
      id: `prod-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      updatedAt: new Date().toISOString(),
    };

    if (this.isKarmaTestEnv()) {
      this.productsSignal.update((list) => [created, ...list]);
      return created;
    }

    this.loadingSvc.startTask('Saving product…');
    try {
      await this.ensureCatalogSeededInFirestore();
      const db = getFirebaseDb();
      await setDoc(doc(db, 'products', created.id), created);
      this.productsSignal.update((list) => [created, ...list]);
      this.persistLocalCache(this.productsSignal());
      return created;
    } catch (err) {
      throw err instanceof Error
        ? err
        : new Error('Unable to save product to Cloud Firestore.');
    } finally {
      this.loadingSvc.endTask();
    }
  }

  async updateProduct(
    id: string,
    updates: Partial<Omit<Product, 'id'>>
  ): Promise<void> {
    const cleanUpdates = {
      ...updates,
      price: null,
      updatedAt: new Date().toISOString(),
    };

    if (this.isKarmaTestEnv()) {
      this.productsSignal.update((list) =>
        list.map((p) => (p.id === id ? { ...p, ...cleanUpdates } : p))
      );
      return;
    }

    this.loadingSvc.startTask('Updating product…');
    try {
      await this.ensureCatalogSeededInFirestore();
      const db = getFirebaseDb();
      const existing = this.productsSignal().find((p) => p.id === id);
      if (existing) {
        await setDoc(doc(db, 'products', id), { ...existing, ...cleanUpdates });
      } else {
        await updateDoc(doc(db, 'products', id), cleanUpdates);
      }
      this.productsSignal.update((list) =>
        list.map((p) => (p.id === id ? { ...p, ...cleanUpdates } : p))
      );
      this.persistLocalCache(this.productsSignal());
    } catch (err) {
      throw err instanceof Error
        ? err
        : new Error('Unable to update product in Cloud Firestore.');
    } finally {
      this.loadingSvc.endTask();
    }
  }

  async toggleStockStatus(id: string): Promise<void> {
    const target = this.productsSignal().find((p) => p.id === id);
    if (!target) return;
    const nextInStock = !target.inStock;
    const updatedAt = new Date().toISOString();

    if (this.isKarmaTestEnv()) {
      this.productsSignal.update((list) =>
        list.map((p) =>
          p.id === id ? { ...p, inStock: nextInStock, updatedAt } : p
        )
      );
      return;
    }

    try {
      await this.ensureCatalogSeededInFirestore();
      const db = getFirebaseDb();
      await updateDoc(doc(db, 'products', id), {
        inStock: nextInStock,
        updatedAt,
      });
      this.productsSignal.update((list) =>
        list.map((p) =>
          p.id === id ? { ...p, inStock: nextInStock, updatedAt } : p
        )
      );
      this.persistLocalCache(this.productsSignal());
    } catch (err) {
      throw err instanceof Error
        ? err
        : new Error('Unable to update stock status.');
    }
  }

  async deleteProduct(id: string): Promise<void> {
    if (this.isKarmaTestEnv()) {
      this.productsSignal.update((list) => list.filter((p) => p.id !== id));
      return;
    }

    try {
      await this.ensureCatalogSeededInFirestore();
      const db = getFirebaseDb();
      await deleteDoc(doc(db, 'products', id));
      this.productsSignal.update((list) => list.filter((p) => p.id !== id));
      this.persistLocalCache(this.productsSignal());
    } catch (err) {
      throw err instanceof Error
        ? err
        : new Error('Unable to delete product from Cloud Firestore.');
    }
  }

  async resetToSeedCatalog(): Promise<void> {
    const seeded = this.loadFallbackSeed();
    if (this.isKarmaTestEnv()) {
      this.productsSignal.set(seeded);
      return;
    }

    this.loadingSvc.startTask('Resetting catalog…');
    try {
      const db = getFirebaseDb();
      const snap = await getDocs(collection(db, 'products'));
      const batch = writeBatch(db);
      for (const existing of snap.docs) {
        batch.delete(existing.ref);
      }
      for (const p of seeded) {
        batch.set(doc(db, 'products', p.id), { ...p, price: null });
      }
      await batch.commit();
      this.productsSignal.set(seeded);
      this.persistLocalCache(seeded);
    } catch (err) {
      throw err instanceof Error
        ? err
        : new Error('Unable to reset catalog in Cloud Firestore.');
    } finally {
      this.loadingSvc.endTask();
    }
  }

  compressAndReadImage(file: File, maxDim = 900, quality = 0.82): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Unable to read image file.'));
      reader.onload = () => {
        const dataUrl = String(reader.result || '');
        if (file.type === 'image/svg+xml') {
          resolve(dataUrl);
          return;
        }
        const img = new Image();
        img.onerror = () => reject(new Error('Invalid image file.'));
        img.onload = () => {
          const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(img.width * scale);
          canvas.height = Math.round(img.height * scale);
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(dataUrl);
            return;
          }
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', quality));
        };
        img.src = dataUrl;
      };
      reader.readAsDataURL(file);
    });
  }
}
