import {
  AfterViewInit,
  Component,
  ElementRef,
  OnDestroy,
  ViewChild,
  signal,
} from '@angular/core';

interface StageInfo {
  id: number;
  title: string;
  badge: string;
  caption: string;
  startPct: number;
  endPct: number;
}

@Component({
  selector: 'app-supply-chain-animation',
  standalone: true,
  imports: [],
  templateUrl: './supply-chain-animation.component.html',
  styleUrl: './supply-chain-animation.component.scss',
})
export class SupplyChainAnimationComponent implements AfterViewInit, OnDestroy {
  @ViewChild('stageCanvas', { static: true })
  canvasRef!: ElementRef<HTMLCanvasElement>;

  readonly stages: StageInfo[] = [
    {
      id: 0,
      title: '1. Warehouse Dispatch',
      badge: 'MBS Warehouse · Thane',
      caption:
        'Stage 1: Sealed Sch F-II surgical dressings are QC-verified and loaded onto the MBS Healthcare Container Truck.',
      startPct: 0,
      endPct: 0.34,
    },
    {
      id: 1,
      title: '2. Supply Chain Transit',
      badge: 'Express Logistics Hub',
      caption:
        'Stage 2: GPS-tracked container transport maintains sterile dry conditions through the regional supply chain corridor.',
      startPct: 0.34,
      endPct: 0.68,
    },
    {
      id: 2,
      title: '3. Hospital Delivery',
      badge: 'Hospitals & Clinics',
      caption:
        'Stage 3: Container truck arrives at partner hospitals for direct sterile unloading to OT & ward stores.',
      startPct: 0.68,
      endPct: 1,
    },
  ];

  readonly isPlaying = signal(true);
  readonly progress = signal(0); // 0 .. 1
  readonly speed = signal<1 | 1.5 | 2>(1);
  readonly activeStageIndex = signal(0);

  private rafId: number | null = null;
  private lastTs = 0;
  private readonly cycleDurationMs = 18000; // 18 seconds full cycle at 1x

  ngAfterViewInit(): void {
    this.lastTs = performance.now();
    this.loop(this.lastTs);
  }

  ngOnDestroy(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
    }
  }

  togglePlay(): void {
    this.isPlaying.update((v) => !v);
    if (this.isPlaying()) {
      this.lastTs = performance.now();
    }
  }

  restart(): void {
    this.progress.set(0);
    this.activeStageIndex.set(0);
    this.isPlaying.set(true);
    this.lastTs = performance.now();
    this.drawScene(0);
  }

  cycleSpeed(): void {
    const cur = this.speed();
    this.speed.set(cur === 1 ? 1.5 : cur === 1.5 ? 2 : 1);
  }

  jumpToStage(stage: StageInfo): void {
    this.progress.set(stage.startPct + 0.01);
    this.activeStageIndex.set(stage.id);
    this.drawScene(this.progress());
  }

  onScrub(event: Event): void {
    const input = event.target as HTMLInputElement;
    const val = Math.min(1, Math.max(0, Number(input.value) / 1000));
    this.progress.set(val);
    this.updateActiveStage(val);
    this.drawScene(val);
  }

  private updateActiveStage(t: number): void {
    if (t < 0.34) {
      this.activeStageIndex.set(0);
    } else if (t < 0.68) {
      this.activeStageIndex.set(1);
    } else {
      this.activeStageIndex.set(2);
    }
  }

  private loop = (ts: number): void => {
    const dt = ts - this.lastTs;
    this.lastTs = ts;

    if (this.isPlaying()) {
      const next = (this.progress() + (dt * this.speed()) / this.cycleDurationMs) % 1;
      this.progress.set(next);
      this.updateActiveStage(next);
    }

    this.drawScene(this.progress());
    this.rafId = requestAnimationFrame(this.loop);
  };

  private drawScene(t: number): void {
    const canvas = this.canvasRef?.nativeElement;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = canvas.width; // 1100
    const H = canvas.height; // 440

    ctx.clearRect(0, 0, W, H);

    // 1. Sky backdrop (subtle transition from morning warehouse -> daylight transit -> crisp hospital)
    const skyGrad = ctx.createLinearGradient(0, 0, 0, H - 110);
    skyGrad.addColorStop(0, '#0d1e33');
    skyGrad.addColorStop(0.55, '#1e4260');
    skyGrad.addColorStop(1, '#315d7c');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, W, H);

    // Subtle stars / ambient dots & drifting clouds
    this.drawClouds(ctx, W, t);

    // Distant skyline / hills parallax
    this.drawParallaxSkyline(ctx, W, H, t);

    // Road & ground
    const groundY = H - 110;
    ctx.fillStyle = '#182b3e';
    ctx.fillRect(0, groundY - 12, W, 14);
    ctx.fillStyle = '#243447';
    ctx.fillRect(0, groundY, W, 110);

    // Highway top & bottom curbs
    ctx.fillStyle = '#4f647a';
    ctx.fillRect(0, groundY, W, 4);
    ctx.fillRect(0, H - 24, W, 4);

    // Dashed lane lines (scroll when truck is driving)
    const roadShift = t >= 0.25 && t <= 0.78 ? ((t - 0.25) * 4800) % 72 : 0;
    ctx.fillStyle = '#f2c97d';
    for (let x = -72; x < W + 72; x += 72) {
      ctx.fillRect(x - roadShift, groundY + 46, 38, 5);
    }

    // Top route progress bar inside canvas
    this.drawRouteHeader(ctx, W, t);

    // Stage-specific world objects & truck position
    if (t < 0.34) {
      // STAGE 1: WAREHOUSE LOADING
      const p = t / 0.34;
      this.drawWarehouse(ctx, 40, groundY - 215, p);

      // Truck parked at loading bay, then pulls out smoothly near end of stage 1
      const moveOut = p > 0.78 ? ((p - 0.78) / 0.22) * 180 : 0;
      const truckX = 290 + moveOut;
      const doorOpen = p < 0.65;
      const wheelRot = moveOut * 0.08;

      this.drawContainerTruck(ctx, truckX, groundY - 2, wheelRot, doorOpen, p);

      // Animated boxes loading into container during p in [0.05, 0.60]
      if (p < 0.62) {
        this.drawLoadingCartons(ctx, 225, truckX + 18, groundY - 48, p / 0.62);
      }

      // Status pill over bay
      if (p >= 0.62) {
        this.drawCanvasBadge(
          ctx,
          truckX + 150,
          groundY - 178,
          p > 0.78 ? 'DISPATCHED · EN ROUTE' : 'SEALED · QC VERIFIED',
          '#116b3a',
          '#e6f7ee'
        );
      }
    } else if (t < 0.68) {
      // STAGE 2: SUPPLY CHAIN HIGHWAY & HUB
      const p = (t - 0.34) / 0.34;

      // Regional supply chain hub sliding past in background
      const hubX = 1120 - p * 1420;
      this.drawSupplyChainHub(ctx, hubX, groundY - 190, p);

      // Truck drives smoothly across center with slight suspension bounce
      const truckX = 140 + Math.sin(p * Math.PI) * 160 + (p - 0.5) * 260;
      const bounce = Math.sin(p * Math.PI * 16) * 1.4;
      const wheelRot = p * Math.PI * 24;

      this.drawContainerTruck(ctx, truckX, groundY - 2 + bounce, wheelRot, false, 1);

      // Telemetry scan lines when passing hub
      if (hubX > 150 && hubX < 750) {
        this.drawTelemetryScan(ctx, truckX + 160, groundY - 125, hubX + 120, groundY - 165);
      }

      this.drawCanvasBadge(
        ctx,
        truckX + 155,
        groundY - 180 + bounce,
        'SUPPLY CHAIN · GPS TRACKED · 22°C DRY',
        '#1b2f4b',
        '#fff3e0'
      );
    } else {
      // STAGE 3: HOSPITAL DELIVERY
      const p = (t - 0.68) / 0.32;

      // Hospital on right side
      this.drawHospital(ctx, 680, groundY - 255, p);

      // Truck arrives from left and parks at hospital receiving bay
      const arriveProgress = Math.min(1, p / 0.38);
      const easedArrive = 1 - Math.pow(1 - arriveProgress, 3);
      const truckX = -60 + easedArrive * 360;
      const wheelRot = arriveProgress * Math.PI * 10;
      const doorOpen = p > 0.42;

      this.drawContainerTruck(ctx, truckX, groundY - 2, wheelRot, doorOpen, 1);

      // Unloading cartons onto hospital medical cart
      if (p > 0.45) {
        const unloadP = Math.min(1, (p - 0.45) / 0.42);
        this.drawHospitalUnloading(ctx, truckX + 22, 680, groundY, unloadP);
      }

      if (p > 0.72) {
        this.drawCanvasBadge(
          ctx,
          560,
          groundY - 210,
          'DELIVERED TO HOSPITAL · BATCH VERIFIED ✓',
          '#116b3a',
          '#e6f7ee'
        );
      }
    }
  }

  private drawClouds(ctx: CanvasRenderingContext2D, W: number, t: number): void {
    const drift = (t * 240) % (W + 260);
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    const clouds = [
      { x: 140, y: 68, s: 1.0 },
      { x: 520, y: 95, s: 0.8 },
      { x: 880, y: 60, s: 1.15 },
    ];
    for (const c of clouds) {
      const cx = ((c.x - drift + W + 260) % (W + 260)) - 130;
      ctx.beginPath();
      ctx.arc(cx, c.y, 24 * c.s, 0, Math.PI * 2);
      ctx.arc(cx + 22 * c.s, c.y - 8 * c.s, 28 * c.s, 0, Math.PI * 2);
      ctx.arc(cx + 48 * c.s, c.y, 22 * c.s, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawParallaxSkyline(
    ctx: CanvasRenderingContext2D,
    W: number,
    H: number,
    t: number
  ): void {
    const baseY = H - 110;
    const shift = (t * 360) % 320;
    ctx.fillStyle = 'rgba(11, 22, 38, 0.45)';
    for (let x = -320; x < W + 320; x += 160) {
      const bx = x - shift;
      ctx.fillRect(bx + 10, baseY - 68, 42, 68);
      ctx.fillRect(bx + 58, baseY - 96, 52, 96);
      ctx.fillRect(bx + 116, baseY - 52, 36, 52);
    }
  }

  private drawRouteHeader(ctx: CanvasRenderingContext2D, W: number, t: number): void {
    const x1 = 160;
    const x2 = W / 2;
    const x3 = W - 160;
    const y = 34;

    ctx.save();
    // Track line
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(x1, y);
    ctx.lineTo(x3, y);
    ctx.stroke();

    // Active progress line
    ctx.strokeStyle = '#e8561e';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(x1, y);
    ctx.lineTo(x1 + (x3 - x1) * t, y);
    ctx.stroke();

    const nodes = [
      { x: x1, label: 'WAREHOUSE (THANE)', active: t >= 0 },
      { x: x2, label: 'SUPPLY CHAIN HUB', active: t >= 0.34 },
      { x: x3, label: 'HOSPITALS', active: t >= 0.68 },
    ];
    ctx.font = 'bold 11px Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    for (const n of nodes) {
      ctx.fillStyle = n.active ? '#e8561e' : '#2a4663';
      ctx.beginPath();
      ctx.arc(n.x, y, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = n.active ? '#ffffff' : 'rgba(255,255,255,0.6)';
      ctx.fillText(n.label, n.x, y + 22);
    }
    ctx.restore();
  }

  private drawWarehouse(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    p: number
  ): void {
    ctx.save();
    // Main warehouse structure
    ctx.fillStyle = '#e8eff6';
    ctx.fillRect(x, y + 30, 235, 185);
    // Roof truss
    ctx.fillStyle = '#1b2f4b';
    ctx.beginPath();
    ctx.moveTo(x - 10, y + 30);
    ctx.lineTo(x + 118, y);
    ctx.lineTo(x + 245, y + 30);
    ctx.closePath();
    ctx.fill();

    // Signboard
    ctx.fillStyle = '#e8561e';
    ctx.fillRect(x + 18, y + 40, 200, 28);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 13px Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('MBS WAREHOUSE · THANE', x + 118, y + 59);

    // Loading bay shutter opening
    ctx.fillStyle = '#152538';
    ctx.fillRect(x + 125, y + 92, 95, 123);

    const shutterHeight = p < 0.68 ? 18 : 18 + Math.min(1, (p - 0.68) / 0.15) * 95;
    ctx.fillStyle = '#8fa3b8';
    ctx.fillRect(x + 125, y + 92, 95, shutterHeight);

    // Stacked inventory shelves inside warehouse window
    ctx.fillStyle = '#c9a56a';
    ctx.fillRect(x + 24, y + 100, 34, 24);
    ctx.fillRect(x + 64, y + 100, 34, 24);
    ctx.fillRect(x + 24, y + 132, 34, 24);
    ctx.fillRect(x + 64, y + 132, 34, 24);
    ctx.fillRect(x + 24, y + 164, 74, 48);
    ctx.fillStyle = '#1b2f4b';
    ctx.font = 'bold 10px Segoe UI, sans-serif';
    ctx.fillText('SCH F-II', x + 61, y + 192);
    ctx.restore();
  }

  private drawSupplyChainHub(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    _p: number
  ): void {
    ctx.save();
    ctx.fillStyle = '#dbe6f2';
    ctx.fillRect(x, y + 20, 240, 170);
    ctx.fillStyle = '#1b2f4b';
    ctx.fillRect(x - 6, y, 252, 26);
    ctx.fillStyle = '#c9a56a';
    ctx.font = 'bold 12px Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('SUPPLY CHAIN LOGISTICS HUB', x + 120, y + 17);

    // Glass control room & radar/GPS tower
    ctx.fillStyle = '#2f5870';
    ctx.fillRect(x + 20, y + 46, 200, 56);
    ctx.fillStyle = '#8be0b0';
    ctx.font = 'bold 11px Segoe UI, sans-serif';
    ctx.fillText('DISPATCH & COLD-DRY CHECKPOINT', x + 120, y + 78);

    // Bay doors
    ctx.fillStyle = '#9bb0c4';
    ctx.fillRect(x + 28, y + 116, 80, 74);
    ctx.fillRect(x + 132, y + 116, 80, 74);
    ctx.restore();
  }

  private drawHospital(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    _p: number
  ): void {
    ctx.save();
    // Main hospital building
    ctx.fillStyle = '#f5f9fc';
    ctx.fillRect(x, y + 25, 360, 230);

    // Top parapet & sign
    ctx.fillStyle = '#1b2f4b';
    ctx.fillRect(x - 6, y + 12, 372, 38);

    // Medical Cross emblem
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(x + 42, y + 31, 15, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#e8561e';
    ctx.fillRect(x + 39, y + 21, 6, 20);
    ctx.fillRect(x + 32, y + 28, 20, 6);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 15px Segoe UI, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('PARTNER HOSPITAL · OT & WARDS', x + 70, y + 36);

    // Windows grid
    ctx.fillStyle = '#9ec5e0';
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 5; col++) {
        ctx.fillRect(x + 24 + col * 66, y + 66 + row * 46, 46, 30);
      }
    }

    // Hospital emergency/receiving entrance canopy
    ctx.fillStyle = '#e8561e';
    ctx.fillRect(x + 14, y + 168, 130, 12);
    ctx.fillStyle = '#1b2f4b';
    ctx.fillRect(x + 26, y + 180, 106, 75);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 10px Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('RECEIVING BAY', x + 79, y + 202);
    ctx.restore();
  }

  private drawContainerTruck(
    ctx: CanvasRenderingContext2D,
    x: number,
    groundY: number,
    wheelRot: number,
    rearDoorOpen: boolean,
    _p: number
  ): void {
    ctx.save();

    // Shadow under truck
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath();
    ctx.ellipse(x + 175, groundY + 4, 178, 8, 0, 0, Math.PI * 2);
    ctx.fill();

    // Chassis bar
    ctx.fillStyle = '#101d2e';
    ctx.fillRect(x + 10, groundY - 34, 330, 12);

    // Container box (left/rear part of truck)
    const boxX = x + 6;
    const boxY = groundY - 148;
    const boxW = 242;
    const boxH = 114;

    // Container body
    const cGrad = ctx.createLinearGradient(boxX, boxY, boxX, boxY + boxH);
    cGrad.addColorStop(0, '#ffffff');
    cGrad.addColorStop(1, '#e6eef5');
    ctx.fillStyle = cGrad;
    ctx.strokeStyle = '#b9c8d9';
    ctx.lineWidth = 2;
    ctx.fillRect(boxX, boxY, boxW, boxH);
    ctx.strokeRect(boxX, boxY, boxW, boxH);

    // Container ribbing lines
    ctx.strokeStyle = 'rgba(27, 47, 75, 0.09)';
    ctx.lineWidth = 1.5;
    for (let rx = boxX + 24; rx < boxX + boxW - 10; rx += 22) {
      ctx.beginPath();
      ctx.moveTo(rx, boxY + 6);
      ctx.lineTo(rx, boxY + boxH - 6);
      ctx.stroke();
    }

    // Orange & navy accent stripe on container
    ctx.fillStyle = '#1b2f4b';
    ctx.fillRect(boxX, boxY + boxH - 22, boxW, 22);
    ctx.fillStyle = '#e8561e';
    ctx.fillRect(boxX, boxY + boxH - 27, boxW, 5);

    // Medical Cross & MBS Healthcare Branding on Container
    ctx.fillStyle = '#e8561e';
    ctx.fillRect(boxX + 30, boxY + 24, 10, 32);
    ctx.fillRect(boxX + 19, boxY + 35, 32, 10);

    ctx.fillStyle = '#1b2f4b';
    ctx.font = 'bold 17px Segoe UI, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('MBS HEALTHCARE', boxX + 62, boxY + 42);
    ctx.fillStyle = '#5a6b80';
    ctx.font = 'bold 11px Segoe UI, sans-serif';
    ctx.fillText('SURGICAL DRESSINGS · STERILE SUPPLY', boxX + 62, boxY + 60);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 10px Segoe UI, sans-serif';
    ctx.fillText('THANE  ➔  SUPPLY CHAIN  ➔  HOSPITALS', boxX + 18, boxY + boxH - 7);

    // Rear door indicator (left side of container)
    if (rearDoorOpen) {
      ctx.fillStyle = '#1b2f4b';
      ctx.fillRect(boxX - 4, boxY + 8, 14, boxH - 12);
      ctx.fillStyle = '#c9a56a';
      ctx.fillRect(boxX - 2, boxY + 14, 10, 20);
      ctx.fillRect(boxX - 2, boxY + 42, 10, 20);
    }

    // Truck Cab (front right)
    const cabX = x + 252;
    const cabY = groundY - 124;
    ctx.fillStyle = '#e8561e';
    ctx.beginPath();
    ctx.moveTo(cabX, cabY + 90);
    ctx.lineTo(cabX, cabY + 8);
    ctx.quadraticCurveTo(cabX, cabY, cabX + 10, cabY);
    ctx.lineTo(cabX + 56, cabY);
    ctx.lineTo(cabX + 86, cabY + 42);
    ctx.lineTo(cabX + 92, cabY + 90);
    ctx.closePath();
    ctx.fill();

    // Cab lower bumper
    ctx.fillStyle = '#1b2f4b';
    ctx.fillRect(cabX - 2, groundY - 36, 98, 14);

    // Windshield
    ctx.fillStyle = '#b9dcf2';
    ctx.beginPath();
    ctx.moveTo(cabX + 42, cabY + 10);
    ctx.lineTo(cabX + 54, cabY + 10);
    ctx.lineTo(cabX + 78, cabY + 44);
    ctx.lineTo(cabX + 42, cabY + 44);
    ctx.closePath();
    ctx.fill();

    // Side window & door stripe
    ctx.fillStyle = '#244666';
    ctx.fillRect(cabX + 12, cabY + 14, 24, 28);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(cabX + 8, cabY + 56, 72, 6);

    // Headlight beam
    ctx.fillStyle = '#ffe58f';
    ctx.fillRect(cabX + 86, cabY + 66, 8, 12);
    const beamGrad = ctx.createLinearGradient(cabX + 94, cabY + 72, cabX + 170, cabY + 72);
    beamGrad.addColorStop(0, 'rgba(255, 229, 143, 0.35)');
    beamGrad.addColorStop(1, 'rgba(255, 229, 143, 0)');
    ctx.fillStyle = beamGrad;
    ctx.beginPath();
    ctx.moveTo(cabX + 94, cabY + 66);
    ctx.lineTo(cabX + 170, cabY + 46);
    ctx.lineTo(cabX + 170, cabY + 96);
    ctx.lineTo(cabX + 94, cabY + 78);
    ctx.closePath();
    ctx.fill();

    // Wheels (2 rear axle wheels + 1 front cab wheel)
    this.drawWheel(ctx, x + 56, groundY - 18, wheelRot);
    this.drawWheel(ctx, x + 102, groundY - 18, wheelRot);
    this.drawWheel(ctx, x + 298, groundY - 18, wheelRot);

    ctx.restore();
  }

  private drawWheel(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    angle: number
  ): void {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);

    // Tire
    ctx.fillStyle = '#111827';
    ctx.beginPath();
    ctx.arc(0, 0, 20, 0, Math.PI * 2);
    ctx.fill();

    // Rim
    ctx.fillStyle = '#cbd5e1';
    ctx.beginPath();
    ctx.arc(0, 0, 11, 0, Math.PI * 2);
    ctx.fill();

    // Spokes
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2;
    for (let i = 0; i < 4; i++) {
      ctx.rotate(Math.PI / 4);
      ctx.beginPath();
      ctx.moveTo(-8, 0);
      ctx.lineTo(8, 0);
      ctx.stroke();
    }

    // Center cap
    ctx.fillStyle = '#e8561e';
    ctx.beginPath();
    ctx.arc(0, 0, 3.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  private drawLoadingCartons(
    ctx: CanvasRenderingContext2D,
    startX: number,
    endX: number,
    y: number,
    p: number
  ): void {
    ctx.save();
    for (let i = 0; i < 3; i++) {
      const localP = Math.min(1, Math.max(0, (p - i * 0.25) / 0.45));
      if (localP <= 0 || localP >= 1) continue;
      const cx = startX + (endX - startX) * localP;
      const cy = y - Math.sin(localP * Math.PI) * 14;
      ctx.fillStyle = '#d4a36a';
      ctx.strokeStyle = '#7c5222';
      ctx.lineWidth = 1.5;
      ctx.fillRect(cx, cy, 28, 22);
      ctx.strokeRect(cx, cy, 28, 22);
      ctx.fillStyle = '#e8561e';
      ctx.fillRect(cx + 11, cy + 5, 6, 12);
    }
    ctx.restore();
  }

  private drawTelemetryScan(
    ctx: CanvasRenderingContext2D,
    tx: number,
    ty: number,
    hx: number,
    hy: number
  ): void {
    ctx.save();
    ctx.strokeStyle = 'rgba(139, 224, 176, 0.75)';
    ctx.setLineDash([6, 5]);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(tx, ty);
    ctx.lineTo(hx, hy);
    ctx.stroke();
    ctx.restore();
  }

  private drawHospitalUnloading(
    ctx: CanvasRenderingContext2D,
    truckRearX: number,
    hospitalX: number,
    groundY: number,
    p: number
  ): void {
    ctx.save();
    // Trolley moving cartons from truck rear toward hospital door
    const trolleyX = truckRearX - 24 + p * (hospitalX + 40 - (truckRearX - 24));
    const trolleyY = groundY - 34;

    // Trolley frame
    ctx.fillStyle = '#64748b';
    ctx.fillRect(trolleyX, trolleyY + 14, 52, 5);
    ctx.fillRect(trolleyX + 46, trolleyY - 12, 4, 28);
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.arc(trolleyX + 10, groundY - 11, 5, 0, Math.PI * 2);
    ctx.arc(trolleyX + 42, groundY - 11, 5, 0, Math.PI * 2);
    ctx.fill();

    // Sterile boxes on trolley
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#1b2f4b';
    ctx.lineWidth = 1.5;
    ctx.fillRect(trolleyX + 6, trolleyY - 8, 34, 22);
    ctx.strokeRect(trolleyX + 6, trolleyY - 8, 34, 22);
    ctx.fillStyle = '#e8561e';
    ctx.fillRect(trolleyX + 20, trolleyY - 3, 6, 12);
    ctx.fillRect(trolleyX + 17, trolleyY, 12, 6);
    ctx.restore();
  }

  private drawCanvasBadge(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    text: string,
    fg: string,
    bg: string
  ): void {
    ctx.save();
    ctx.font = 'bold 12px Segoe UI, sans-serif';
    const w = ctx.measureText(text).width + 26;
    const h = 28;
    const rx = cx - w / 2;
    const ry = cy - h / 2;

    ctx.fillStyle = bg;
    ctx.strokeStyle = fg;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(rx, ry, w, h, 14);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, cx, cy);
    ctx.restore();
  }
}
