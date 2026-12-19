import {
  Component,
  HostListener,
  OnDestroy,
  computed,
  inject,
  signal,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ProductService } from '../../services/product.service';
import { Product, ProductSpec } from '../../models/mbs.models';

interface ProductFormState {
  id: string | null;
  name: string;
  category: string;
  customCategory: string;
  unit: string;
  inStock: boolean;
  description: string;
  images: string[];
  specs: ProductSpec[];
  features: string[];
}

@Component({
  selector: 'app-admin-products',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './admin-products.component.html',
  styleUrl: './admin-products.component.scss',
})
export class AdminProductsComponent implements OnDestroy {
  readonly productService = inject(ProductService);

  readonly searchQuery = signal('');
  readonly categoryFilter = signal('All');
  readonly stockFilter = signal<'all' | 'in' | 'out'>('all');

  readonly modalOpen = signal(false);
  readonly isDragging = signal(false);
  readonly uploadingImages = signal(false);
  readonly toastMessage = signal('');
  readonly errorMessage = signal('');

  form: ProductFormState = this.createEmptyForm();
  newFeatureText = '';

  readonly filteredProducts = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    const cat = this.categoryFilter();
    const stk = this.stockFilter();

    return this.productService.products().filter((p) => {
      if (cat !== 'All' && p.category !== cat) return false;
      if (stk === 'in' && !p.inStock) return false;
      if (stk === 'out' && p.inStock) return false;
      if (!q) return true;
      return `${p.name} ${p.category} ${p.description}`.toLowerCase().includes(q);
    });
  });

  private createEmptyForm(): ProductFormState {
    return {
      id: null,
      name: '',
      category: this.productService.categories()[0] || 'Medical Gauze',
      customCategory: '',
      unit: 'Pack',
      inStock: true,
      description: '',
      images: [],
      specs: [
        { label: 'Material', value: '100% Cotton / Sch F-II' },
        { label: 'Sterility', value: 'Sterile / EO' },
      ],
      features: ['Hygienically packed'],
    };
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.modalOpen()) {
      this.closeModal();
    }
  }

  ngOnDestroy(): void {
    this.setBodyScrollLock(false);
  }

  private setBodyScrollLock(locked: boolean): void {
    if (typeof document === 'undefined') return;
    document.body.style.overflow = locked ? 'hidden' : '';
  }

  openAddModal(): void {
    this.form = this.createEmptyForm();
    this.newFeatureText = '';
    this.modalOpen.set(true);
    this.setBodyScrollLock(true);
  }

  openEditModal(p: Product): void {
    this.form = {
      id: p.id,
      name: p.name,
      category: p.category,
      customCategory: '',
      unit: p.unit || 'Pack',
      inStock: p.inStock,
      description: p.description,
      images: [...p.images],
      specs: p.specs.map((s) => ({ ...s })),
      features: [...p.features],
    };
    this.newFeatureText = '';
    this.modalOpen.set(true);
    this.setBodyScrollLock(true);
  }

  closeModal(): void {
    this.modalOpen.set(false);
    this.setBodyScrollLock(false);
  }

  async toggleStock(product: Product): Promise<void> {
    this.errorMessage.set('');
    try {
      await this.productService.toggleStockStatus(product.id);
      this.showToast(
        `"${product.name}" marked as ${!product.inStock ? 'In Stock' : 'Out of Stock'}.`
      );
    } catch (err) {
      this.showError(err instanceof Error ? err.message : 'Unable to update stock status.');
    }
  }

  async deleteProduct(product: Product): Promise<void> {
    if (!confirm(`Delete "${product.name}" from the catalog?`)) return;
    this.errorMessage.set('');
    try {
      await this.productService.deleteProduct(product.id);
      this.showToast(`Deleted "${product.name}".`);
    } catch (err) {
      this.showError(err instanceof Error ? err.message : 'Unable to delete product.');
    }
  }

  async resetCatalog(): Promise<void> {
    if (
      !confirm(
        'Restore the default 30-product MBS Healthcare catalog? Any custom edits will be replaced.'
      )
    ) {
      return;
    }
    this.errorMessage.set('');
    try {
      await this.productService.resetToSeedCatalog();
      this.showToast('Default product catalog restored.');
    } catch (err) {
      this.showError(err instanceof Error ? err.message : 'Unable to reset catalog.');
    }
  }

  // Image Upload handlers
  onFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    if (input.files && input.files.length > 0) {
      void this.handleFiles(input.files);
      input.value = '';
    }
  }

  onDragOver(event: DragEvent): void {
    event.preventDefault();
    this.isDragging.set(true);
  }

  onDragLeave(event: DragEvent): void {
    event.preventDefault();
    this.isDragging.set(false);
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    this.isDragging.set(false);
    if (event.dataTransfer?.files && event.dataTransfer.files.length > 0) {
      void this.handleFiles(event.dataTransfer.files);
    }
  }

  private async handleFiles(fileList: FileList): Promise<void> {
    this.uploadingImages.set(true);
    try {
      const files = Array.from(fileList).filter((f) =>
        f.type.startsWith('image/')
      );
      for (const file of files) {
        const dataUrl = await this.productService.compressAndReadImage(file);
        this.form.images = [...this.form.images, dataUrl];
      }
    } finally {
      this.uploadingImages.set(false);
    }
  }

  makePrimaryImage(index: number): void {
    if (index === 0 || index >= this.form.images.length) return;
    const copy = [...this.form.images];
    const [picked] = copy.splice(index, 1);
    copy.unshift(picked);
    this.form.images = copy;
  }

  removeImage(index: number): void {
    this.form.images = this.form.images.filter((_, i) => i !== index);
  }

  // Specs & Features
  addSpecRow(): void {
    this.form.specs = [...this.form.specs, { label: '', value: '' }];
  }

  removeSpecRow(index: number): void {
    this.form.specs = this.form.specs.filter((_, i) => i !== index);
  }

  addFeature(): void {
    const val = this.newFeatureText.trim();
    if (!val) return;
    this.form.features = [...this.form.features, val];
    this.newFeatureText = '';
  }

  removeFeature(index: number): void {
    this.form.features = this.form.features.filter((_, i) => i !== index);
  }

  async saveProduct(): Promise<void> {
    const finalCategory =
      this.form.category === '__custom__'
        ? this.form.customCategory.trim() || 'Medical Gauze'
        : this.form.category;

    const cleanSpecs = this.form.specs
      .map((s) => ({ label: s.label.trim(), value: s.value.trim() }))
      .filter((s) => s.label && s.value);

    const payload = {
      name: this.form.name.trim(),
      category: finalCategory,
      price: null,
      unit: this.form.unit.trim() || 'Pack',
      inStock: this.form.inStock,
      description: this.form.description.trim(),
      images: [...this.form.images],
      specs: cleanSpecs,
      features: this.form.features.map((f) => f.trim()).filter(Boolean),
    };

    if (!payload.name) return;

    this.errorMessage.set('');
    try {
      if (this.form.id) {
        await this.productService.updateProduct(this.form.id, payload);
        this.showToast(`Updated "${payload.name}" successfully.`);
      } else {
        await this.productService.addProduct(payload);
        this.showToast(`Added "${payload.name}" to catalog.`);
      }

      this.closeModal();
    } catch (err) {
      this.showError(
        err instanceof Error ? err.message : 'Unable to save product changes.'
      );
    }
  }

  private showToast(msg: string): void {
    this.toastMessage.set(msg);
    setTimeout(() => {
      if (this.toastMessage() === msg) {
        this.toastMessage.set('');
      }
    }, 3200);
  }

  private showError(msg: string): void {
    this.errorMessage.set(msg);
    setTimeout(() => {
      if (this.errorMessage() === msg) {
        this.errorMessage.set('');
      }
    }, 5000);
  }
}
