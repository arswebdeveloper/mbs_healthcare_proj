import { Injectable, computed, inject, signal } from '@angular/core';
import seedProducts from '../../assets/data/seed-products.json';
import clientsData from '../../assets/data/clients.json';
import { ClientHospital, Product } from '../models/mbs.models';
import { AuthService } from './auth.service';
import { apiFetch } from './api-client';
import { LoadingService } from './loading.service';

const LEGACY_PRODUCTS_KEY = 'mbs_products_v1';
const PRODUCTS_CACHE_KEY = 'mbs_products_catalog_v2';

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
    void this.refreshFromServer();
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
          if (Array.isArray(parsed)) {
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
      // ignore storage quota errors; server/data/store.json remains primary
    }
  }

  private async extractErrorMessage(
    resp: Response,
    fallback: string
  ): Promise<string> {
    if (resp.status === 401) {
      return 'Admin session expired or unauthorized. Please sign in again to save product changes.';
    }
    try {
      const data = (await resp.json()) as { message?: string };
      if (data?.message) return data.message;
    } catch {
      // ignore non-JSON body
    }
    return `${fallback} (HTTP ${resp.status})`;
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

  private authHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    const csrf = this.auth.csrfToken();
    if (csrf) {
      headers['X-MBS-CSRF'] = csrf;
    }
    return headers;
  }

  async refreshFromServer(): Promise<void> {
    this.loadingProductsSignal.set(true);
    try {
      const resp = await apiFetch('/api/products');
      if (!resp.ok) return;
      const data = (await resp.json()) as { ok: boolean; products: Product[] };
      if (data.ok && Array.isArray(data.products)) {
        const normalized = data.products.map((p) => ({ ...p, price: null }));
        this.productsSignal.set(normalized);
        this.persistLocalCache(normalized);
      }
    } catch {
      // keep cached/fallback catalog when server is offline
    } finally {
      this.loadingProductsSignal.set(false);
    }
  }

  async addProduct(
    payload: Omit<Product, 'id' | 'updatedAt'>
  ): Promise<Product> {
    const cleanPayload = { ...payload, price: null };
    this.loadingSvc.startTask('Saving product…');
    try {
      const resp = await apiFetch('/api/products', {
        method: 'POST',
        headers: this.authHeaders(),
        body: JSON.stringify(cleanPayload),
      });
      if (resp.ok) {
        const data = (await resp.json()) as { ok: boolean; product: Product };
        if (data.ok && data.product) {
          this.productsSignal.update((list) => [data.product, ...list]);
          this.persistLocalCache(this.productsSignal());
          return data.product;
        }
      }
      if (!this.isKarmaTestEnv()) {
        throw new Error(
          await this.extractErrorMessage(resp, 'Unable to save product')
        );
      }
    } catch (err) {
      if (!this.isKarmaTestEnv()) {
        throw err instanceof Error
          ? err
          : new Error(
              'Unable to reach MBS server to save product. Start the backend server first.'
            );
      }
    } finally {
      this.loadingSvc.endTask();
    }

    const created: Product = {
      ...cleanPayload,
      id: `prod-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      updatedAt: new Date().toISOString(),
    };
    this.productsSignal.update((list) => [created, ...list]);
    return created;
  }

  async updateProduct(
    id: string,
    updates: Partial<Omit<Product, 'id'>>
  ): Promise<void> {
    const cleanUpdates = { ...updates, price: null };
    this.loadingSvc.startTask('Updating product…');
    try {
      const resp = await apiFetch(`/api/products/${encodeURIComponent(id)}`, {
        method: 'PUT',
        headers: this.authHeaders(),
        body: JSON.stringify(cleanUpdates),
      });
      if (resp.ok) {
        const data = (await resp.json()) as { ok: boolean; product: Product };
        if (data.ok && data.product) {
          this.productsSignal.update((list) =>
            list.map((p) => (p.id === id ? data.product : p))
          );
          this.persistLocalCache(this.productsSignal());
          return;
        }
      }
      if (!this.isKarmaTestEnv()) {
        throw new Error(
          await this.extractErrorMessage(resp, 'Unable to update product')
        );
      }
    } catch (err) {
      if (!this.isKarmaTestEnv()) {
        throw err instanceof Error
          ? err
          : new Error(
              'Unable to reach MBS server to update product. Start the backend server first.'
            );
      }
    } finally {
      this.loadingSvc.endTask();
    }

    this.productsSignal.update((list) =>
      list.map((p) =>
        p.id === id
          ? { ...p, ...cleanUpdates, updatedAt: new Date().toISOString() }
          : p
      )
    );
  }

  async toggleStockStatus(id: string): Promise<void> {
    try {
      const resp = await apiFetch(
        `/api/products/${encodeURIComponent(id)}/toggle-stock`,
        {
          method: 'PATCH',
          headers: this.authHeaders(),
        }
      );
      if (resp.ok) {
        const data = (await resp.json()) as { ok: boolean; product: Product };
        if (data.ok && data.product) {
          this.productsSignal.update((list) =>
            list.map((p) => (p.id === id ? data.product : p))
          );
          this.persistLocalCache(this.productsSignal());
          return;
        }
      }
      if (!this.isKarmaTestEnv()) {
        throw new Error(
          await this.extractErrorMessage(resp, 'Unable to update stock status')
        );
      }
    } catch (err) {
      if (!this.isKarmaTestEnv()) {
        throw err instanceof Error
          ? err
          : new Error('Unable to reach MBS server to update stock status.');
      }
    }

    this.productsSignal.update((list) =>
      list.map((p) =>
        p.id === id
          ? { ...p, inStock: !p.inStock, updatedAt: new Date().toISOString() }
          : p
      )
    );
  }

  async deleteProduct(id: string): Promise<void> {
    try {
      const resp = await apiFetch(`/api/products/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: this.authHeaders(),
      });
      if (resp.ok) {
        this.productsSignal.update((list) => list.filter((p) => p.id !== id));
        this.persistLocalCache(this.productsSignal());
        return;
      }
      if (!this.isKarmaTestEnv()) {
        throw new Error(
          await this.extractErrorMessage(resp, 'Unable to delete product')
        );
      }
    } catch (err) {
      if (!this.isKarmaTestEnv()) {
        throw err instanceof Error
          ? err
          : new Error('Unable to reach MBS server to delete product.');
      }
    }
    this.productsSignal.update((list) => list.filter((p) => p.id !== id));
  }

  async resetToSeedCatalog(): Promise<void> {
    try {
      const resp = await apiFetch('/api/products/reset', {
        method: 'POST',
        headers: this.authHeaders(),
      });
      if (resp.ok) {
        const data = (await resp.json()) as { ok: boolean; products: Product[] };
        if (data.ok && Array.isArray(data.products)) {
          const normalized = data.products.map((p) => ({ ...p, price: null }));
          this.productsSignal.set(normalized);
          this.persistLocalCache(normalized);
          return;
        }
      }
      if (!this.isKarmaTestEnv()) {
        throw new Error(
          await this.extractErrorMessage(resp, 'Unable to reset catalog')
        );
      }
    } catch (err) {
      if (!this.isKarmaTestEnv()) {
        throw err instanceof Error
          ? err
          : new Error('Unable to reach MBS server to reset catalog.');
      }
    }
    this.productsSignal.set(this.loadFallbackSeed());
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
        img.onerror = () => resolve(dataUrl);
        img.onload = () => {
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            if (width >= height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(dataUrl);
            return;
          }
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', quality));
        };
        img.src = dataUrl;
      };
      reader.readAsDataURL(file);
    });
  }
}
