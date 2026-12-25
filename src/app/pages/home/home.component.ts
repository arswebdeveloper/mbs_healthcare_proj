import {
  AfterViewInit,
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ProductService } from '../../services/product.service';
import { AnalyticsService } from '../../services/analytics.service';
import { ThemeService } from '../../services/theme.service';
import { EmailJsService } from '../../services/emailjs.service';
import { AuthService } from '../../services/auth.service';
import { TranslateService } from '../../services/translate.service';
import { Product } from '../../models/mbs.models';
import { SupplyChainAnimationComponent } from '../../components/supply-chain-animation/supply-chain-animation.component';
import { sanitizeField, sanitizePhone } from '../../utils/url-safety';

export interface CategoryShowcaseItem {
  name: string;
  count: number;
  image: string;
  tagline: string;
}

@Component({
  selector: 'app-home',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterLink,
    SupplyChainAnimationComponent,
  ],
  templateUrl: './home.component.html',
  styleUrl: './home.component.scss',
})
export class HomeComponent implements OnInit, AfterViewInit, OnDestroy {
  readonly productService = inject(ProductService);
  readonly analytics = inject(AnalyticsService);
  readonly themeService = inject(ThemeService);
  readonly translate = inject(TranslateService);
  private readonly emailJs = inject(EmailJsService);
  private readonly auth = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly hostEl = inject(ElementRef<HTMLElement>);

  readonly brandLetters = 'MBS Healthcare'.split('');
  readonly taglines = [
    'Surgical Dressing Manufacturer',
    'Exporter of Medical Gauze',
    'Hospital-Grade Sterile Quality',
    'Reliable Hospital Supplies',
  ];
  readonly currentTaglineIndex = signal(0);
  readonly taglineFading = signal(false);

  // Animated rolling counters for hero stats
  readonly animatedProductCount = signal(0);
  readonly animatedHospitalCount = signal(0);

  // Header UI state
  readonly mobileMenuOpen = signal(false);
  readonly callMenuOpen = signal(false);
  readonly locationOpen = signal(false);
  readonly productsMenuOpen = signal(false);

  // Hero clinical surgical treatment showcase
  readonly heroPreviewIndex = signal(0);
  readonly heroPreviewImages = [
    {
      src: 'assets/images/hero/treatment-ot.jpg',
      tag: 'Operation Theatre',
      label: 'Sterile Theatre Gauze & Abdominal Mops in OT',
    },
    {
      src: 'assets/images/hero/treatment-bandage.jpg',
      tag: 'Orthopaedic & Trauma Care',
      label: 'Cotton Roller Bandage & Gamjee Padding Application',
    },
    {
      src: 'assets/images/hero/treatment-woundcare.jpg',
      tag: 'Hospital Ward Dressing',
      label: 'Hygienic Sch F-II Gauze Swabs for Wound Care',
    },
  ];

  // Product filtering
  readonly searchQuery = signal('');
  readonly selectedCategory = signal('All');
  readonly stockFilter = signal<'all' | 'in' | 'out'>('all');

  readonly categories = computed(() => [
    'All',
    ...this.productService.categories(),
  ]);

  readonly categoryShowcase = computed<CategoryShowcaseItem[]>(() => {
    const products = this.productService.products();
    const taglinesMap: Record<string, string> = {
      'Medical Gauze': 'Sch F-II absorbent & X-ray detectable swabs',
      'Bandages & Pads': 'Gamjee rolls, roller bandages & wound pads',
      'Mops & Gauze': 'Abdominal mops, pledgets & sterile pads',
      'Surgical Sheets': 'ETO-sterile plain, SMS & bed sheets',
      'Cotton Products': 'Surgical cotton wool, balls & soft rolls',
      'Surgical Dressing': 'Combine dressing pads & cotton rollers',
      Disposables: 'Bouffant caps, surgical gloves & aprons',
    };

    return this.productService.categories().map((catName) => {
      const matching = products.filter((p) => p.category === catName);
      const withImg = matching.find((p) => p.images.length > 0);
      return {
        name: catName,
        count: matching.length,
        image:
          withImg?.images[0] || 'assets/images/products/gauze-swab-5pcs.jpg',
        tagline:
          taglinesMap[catName] || 'Hospital-grade sterile surgical supplies',
      };
    });
  });

  readonly filteredProducts = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    const words = q.split(/\s+/).filter(Boolean);
    const cat = this.selectedCategory();
    const stock = this.stockFilter();

    return this.productService.products().filter((p) => {
      if (cat !== 'All' && p.category !== cat) return false;
      if (stock === 'in' && !p.inStock) return false;
      if (stock === 'out' && p.inStock) return false;
      if (words.length === 0) return true;
      const hay = `${p.name} ${p.category} ${p.description}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  });

  // Product detail modal
  readonly activeProduct = signal<Product | null>(null);
  readonly activeImageIndex = signal(0);

  // Quote modal
  readonly quoteModalOpen = signal(false);
  quoteForm = {
    name: '',
    phone: '',
    email: '',
    product: '',
    quantity: '',
    message: '',
    website: '',
  };
  readonly quoteStatus = signal('');
  readonly quoteSubmitting = signal(false);

  // Contact form
  contactForm = {
    name: '',
    phone: '',
    email: '',
    product: '',
    quantity: '',
    message: '',
    website: '',
  };
  readonly contactStatus = signal('');
  readonly contactError = signal('');
  readonly contactSubmitting = signal(false);
  readonly quoteError = signal('');
  readonly enquiryPopupOpen = signal(false);
  readonly enquirySuccessMessage =
    'Thank you for contacting MBS Healthcare! Your enquiry has been submitted successfully. Our team will contact you shortly.';

  readonly openFaqIndex = signal<number | null>(0);
  readonly faqItems: { q: string; a: string }[] = [
    {
      q: 'What surgical dressing products does MBS Healthcare manufacture and supply?',
      a: 'We manufacture and supply 31+ hospital-grade surgical dressings including Sch F-II absorbent gauze cloth, sterile gauze swabs, theatre gauze, X-ray detectable gauze, gamjee rolls & pads, abdominal mops, cotton roller bandages, SMS wrapping sheets, and medical disposables.',
    },
    {
      q: 'Are MBS Healthcare products licensed and quality certified?',
      a: 'Yes. We operate under Manufacturing License MFG/MD/2025/000201 with ISO 13485:2016 certification, CE marking, MD-5 Class A & B compliance, and Sch F-II absorbent gauze quality standards.',
    },
    {
      q: 'How can I request a price quote or place a bulk enquiry on this website?',
      a: 'Click "Get a Quote" in the top navigation bar, open any product card and click "Enquire / Ask Price", or fill out the Enquiry form in the Contact section. Our sales team responds promptly with bulk and export quotations.',
    },
    {
      q: 'Do you support bulk hospital orders, custom sizes, and export packaging?',
      a: 'Yes. We supply hospitals, clinics, distributors, and exporters with flexible quantities, custom ply/size configurations, and sterilization-grade pouches labelled with batch number, MFG, and EXP dates.',
    },
    {
      q: 'Where is MBS Healthcare located and what are your working hours?',
      a: 'Our facility is located at 109, 1st Floor, City Commercial Complex, Arif Compound, S. No. 65, Dahisar Naka, Taloja Panvel Road, Thane – 400612, Maharashtra, India. We are open Monday to Saturday, 9:00 AM – 6:00 PM (Sunday closed).',
    },
    {
      q: 'How can I reach Customer Care or Sales directly?',
      a: 'You can call Customer Care at +91 77009 81660 / +91 77009 81661, Sales at +91 70218 64846, chat via the WhatsApp button at the bottom-right, or email sales.mbshealthcare@gmail.com.',
    },
    {
      q: 'Can I view this website in another language?',
      a: 'Yes. Use the Google Translate language selector in the top header to view the website in 25 languages including Hindi, Marathi, Gujarati, Arabic, French, Chinese, and more.',
    },
  ];

  toggleFaq(index: number): void {
    this.openFaqIndex.update((cur) => (cur === index ? null : index));
  }

  private contactLoadedAt = Date.now();
  private quoteOpenedAt = Date.now();

  private taglineInterval: ReturnType<typeof setInterval> | null = null;
  private heroInterval: ReturnType<typeof setInterval> | null = null;
  private counterTimer: ReturnType<typeof setInterval> | null = null;
  private contactStatusTimer: ReturnType<typeof setTimeout> | null = null;
  private quoteStatusTimer: ReturnType<typeof setTimeout> | null = null;
  private observer: IntersectionObserver | null = null;

  @HostListener('document:keydown.escape')
  onEscape(): void {
    this.closeProductModal();
    this.closeQuoteModal();
    this.closeEnquiryPopup();
    this.callMenuOpen.set(false);
    this.locationOpen.set(false);
    this.productsMenuOpen.set(false);
    this.translate.menuOpen.set(false);
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(ev: MouseEvent): void {
    const target = ev.target as HTMLElement | null;
    if (this.translate.menuOpen() && !target?.closest('.lang-wrap')) {
      this.translate.menuOpen.set(false);
    }
    if (this.callMenuOpen() && !target?.closest('.hc')) {
      this.callMenuOpen.set(false);
    }
  }

  ngOnInit(): void {
    // Returning to public site clears any active admin session so re-login is required
    if (this.auth.isLoggedIn()) {
      this.auth.logout();
    }
    this.contactLoadedAt = Date.now();
    const requestedProductId = sanitizeField(
      this.route.snapshot.queryParamMap.get('product') || '',
      80
    );
    if (requestedProductId) {
      const matched = this.productService
        .products()
        .find((p) => p.id === requestedProductId);
      if (matched) {
        this.openProductModal(matched);
      }
    }
    this.analytics.recordSiteVisit();
    this.startCounters();

    this.taglineInterval = setInterval(() => {
      this.taglineFading.set(true);
      setTimeout(() => {
        this.currentTaglineIndex.update((i) => (i + 1) % this.taglines.length);
        this.taglineFading.set(false);
      }, 450);
    }, 3200);

    this.heroInterval = setInterval(() => {
      this.heroPreviewIndex.update(
        (i) => (i + 1) % this.heroPreviewImages.length
      );
    }, 4200);
  }

  ngAfterViewInit(): void {
    this.translate.initGoogleTranslate('google_translate_element');
    const targets: Element[] = Array.from(
      this.hostEl.nativeElement.querySelectorAll('.reveal-on-scroll')
    );

    if (typeof IntersectionObserver === 'undefined') {
      targets.forEach((el) => el.classList.add('revealed'));
      return;
    }

    this.observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add('revealed');
            this.observer?.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.01, rootMargin: '0px 0px -20px 0px' }
    );

    targets.forEach((el) => {
      const rect = el.getBoundingClientRect();
      if (rect.top < window.innerHeight) {
        el.classList.add('revealed');
      } else {
        this.observer?.observe(el);
      }
    });
  }

  ngOnDestroy(): void {
    if (this.taglineInterval) clearInterval(this.taglineInterval);
    if (this.heroInterval) clearInterval(this.heroInterval);
    if (this.counterTimer) clearInterval(this.counterTimer);
    if (this.contactStatusTimer) clearTimeout(this.contactStatusTimer);
    if (this.quoteStatusTimer) clearTimeout(this.quoteStatusTimer);
    this.observer?.disconnect();
    this.syncBodyScrollLock(true);
  }

  private syncBodyScrollLock(forceUnlock = false): void {
    if (typeof document === 'undefined') return;
    const anyModalOpen =
      !forceUnlock &&
      (this.activeProduct() !== null ||
        this.quoteModalOpen() ||
        this.enquiryPopupOpen());
    document.body.style.overflow = anyModalOpen ? 'hidden' : '';
  }

  private setQuoteStatusAutoClear(msg: string): void {
    if (this.quoteStatusTimer) {
      clearTimeout(this.quoteStatusTimer);
    }
    this.quoteStatus.set(msg);
    this.quoteStatusTimer = setTimeout(() => {
      this.quoteStatus.set('');
      this.quoteStatusTimer = null;
    }, 4000);
  }

  private setContactStatusAutoClear(msg: string): void {
    if (this.contactStatusTimer) {
      clearTimeout(this.contactStatusTimer);
    }
    this.contactStatus.set(msg);
    this.contactStatusTimer = setTimeout(() => {
      this.contactStatus.set('');
      this.contactStatusTimer = null;
    }, 4000);
  }

  private startCounters(): void {
    const targetProducts = this.productService.products().length;
    const targetHospitals = this.productService.clients.length;
    let step = 0;
    const totalSteps = 22;

    this.counterTimer = setInterval(() => {
      step++;
      const ratio = step / totalSteps;
      const eased = 1 - Math.pow(1 - ratio, 3);
      this.animatedProductCount.set(Math.round(targetProducts * eased));
      this.animatedHospitalCount.set(Math.round(targetHospitals * eased));

      if (step >= totalSteps && this.counterTimer) {
        clearInterval(this.counterTimer);
        this.counterTimer = null;
      }
    }, 35);
  }

  selectCategoryAndScroll(categoryName: string): void {
    this.selectedCategory.set(categoryName);
    this.productsMenuOpen.set(false);
    this.closeMobileMenu();
    const el = document.getElementById('products');
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  toggleMobileMenu(): void {
    this.mobileMenuOpen.update((v) => !v);
  }

  closeMobileMenu(): void {
    this.mobileMenuOpen.set(false);
  }

  clearSearch(): void {
    this.searchQuery.set('');
    this.selectedCategory.set('All');
    this.stockFilter.set('all');
  }

  openProductModal(product: Product): void {
    this.activeProduct.set(product);
    this.activeImageIndex.set(0);
    this.syncBodyScrollLock();
    this.analytics.recordProductInterest(product.id, product.name, 'view');
  }

  closeProductModal(): void {
    this.activeProduct.set(null);
    this.syncBodyScrollLock();
  }

  openQuoteModal(productName = ''): void {
    this.closeProductModal();
    this.closeMobileMenu();
    this.quoteOpenedAt = Date.now();
    if (productName) {
      this.quoteForm.product = productName;
      const found = this.productService
        .products()
        .find((p) => p.name === productName);
      if (found) {
        this.analytics.recordProductInterest(found.id, found.name, 'enquiry');
      }
    }
    this.quoteStatus.set('');
    this.quoteError.set('');
    this.quoteModalOpen.set(true);
    this.syncBodyScrollLock();
  }

  closeQuoteModal(): void {
    this.quoteModalOpen.set(false);
    this.syncBodyScrollLock();
  }

  closeEnquiryPopup(): void {
    this.enquiryPopupOpen.set(false);
    this.syncBodyScrollLock();
  }

  async submitQuote(): Promise<void> {
    if (this.quoteSubmitting() || this.quoteForm.website.trim()) {
      return;
    }
    if (Date.now() - this.quoteOpenedAt < 1200) {
      this.quoteError.set('Please review your enquiry details before submitting.');
      return;
    }
    const cleanName = sanitizeField(this.quoteForm.name, 120);
    const cleanPhone = sanitizePhone(this.quoteForm.phone);
    const cleanEmail = sanitizeField(this.quoteForm.email, 160);
    const cleanProduct = sanitizeField(this.quoteForm.product, 160);
    const cleanQty = sanitizeField(this.quoteForm.quantity, 80);
    const cleanMsg =
      sanitizeField(this.quoteForm.message, 1500) ||
      `Quote requested for ${cleanProduct || 'MBS Healthcare products'}`;

    if (!cleanName || cleanPhone.length < 7 || !cleanEmail) {
      return;
    }
    this.quoteSubmitting.set(true);
    this.quoteStatus.set('');
    this.quoteError.set('');

    try {
      await this.analytics.recordIncomingMail({
        name: cleanName,
        phone: cleanPhone,
        email: cleanEmail,
        product: cleanProduct || undefined,
        quantity: cleanQty || undefined,
        message: cleanMsg,
        source: 'quote',
      });

      const emailRes = await this.emailJs.sendEnquiryEmails({
        name: cleanName,
        mobileNo: cleanPhone,
        toEmail: cleanEmail,
        quantity: cleanQty,
        product: cleanProduct,
        message: cleanMsg,
      });

      if (emailRes.error) {
        this.quoteError.set(
          `Enquiry saved, but EmailJS failed: ${emailRes.error}`
        );
      } else if (emailRes.missingPublicKey) {
        this.setQuoteStatusAutoClear(
          'Enquiry saved to Admin Portal! Add your EmailJS Public Key in emailjs.config.ts to dispatch Gmail notifications & auto-reply.'
        );
      } else {
        this.setQuoteStatusAutoClear(this.enquirySuccessMessage);
        this.closeQuoteModal();
        this.enquiryPopupOpen.set(true);
        this.syncBodyScrollLock();
      }

      this.quoteForm = {
        name: '',
        phone: '',
        email: '',
        product: '',
        quantity: '',
        message: '',
        website: '',
      };
    } finally {
      this.quoteSubmitting.set(false);
    }
  }

  async submitContact(): Promise<void> {
    if (this.contactSubmitting() || this.contactForm.website.trim()) {
      return;
    }
    if (Date.now() - this.contactLoadedAt < 1200) {
      this.contactError.set('Please complete your enquiry details before submitting.');
      return;
    }
    const cleanName = sanitizeField(this.contactForm.name, 120);
    const cleanPhone = sanitizePhone(this.contactForm.phone);
    const cleanEmail = sanitizeField(this.contactForm.email, 160);
    const cleanProduct = sanitizeField(this.contactForm.product, 160);
    const cleanQty = sanitizeField(this.contactForm.quantity, 80);
    const cleanMsg = sanitizeField(this.contactForm.message, 1500);

    if (!cleanName || cleanPhone.length < 7 || !cleanEmail || !cleanMsg) {
      return;
    }
    this.contactSubmitting.set(true);
    this.contactStatus.set('');
    this.contactError.set('');

    try {
      await this.analytics.recordIncomingMail({
        name: cleanName,
        phone: cleanPhone,
        email: cleanEmail,
        product: cleanProduct || undefined,
        quantity: cleanQty || undefined,
        message: cleanMsg,
        source: 'contact',
      });

      const emailRes = await this.emailJs.sendEnquiryEmails({
        name: cleanName,
        mobileNo: cleanPhone,
        toEmail: cleanEmail,
        quantity: cleanQty,
        product: cleanProduct,
        message: cleanMsg,
      });

      if (emailRes.error) {
        this.contactError.set(
          `Enquiry saved, but EmailJS failed: ${emailRes.error}`
        );
      } else if (emailRes.missingPublicKey) {
        this.setContactStatusAutoClear(
          'Enquiry saved to Admin Portal! Add your EmailJS Public Key in emailjs.config.ts to dispatch Gmail notifications & auto-reply.'
        );
      } else {
        this.setContactStatusAutoClear(this.enquirySuccessMessage);
        this.enquiryPopupOpen.set(true);
        this.syncBodyScrollLock();
      }

      this.contactForm = {
        name: '',
        phone: '',
        email: '',
        product: '',
        quantity: '',
        message: '',
        website: '',
      };
    } finally {
      this.contactSubmitting.set(false);
    }
  }

  trackByProductId(_index: number, item: Product): string {
    return item.id;
  }
}
