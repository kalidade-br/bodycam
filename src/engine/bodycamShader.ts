import { Camera, Effect, PostProcess, Scene } from '@babylonjs/core';
import type { FaceBlurBox, OpticsConfig } from '../types/bodycam';

const BODYCAM_FRAGMENT_SHADER = `
  varying vec2 vUV;
  uniform sampler2D textureSampler;

  uniform float uTime;
  uniform float uAspect;
  uniform float uDistortion;
  uniform float uChromatic;
  uniform float uGrain;
  uniform float uVignette;
  uniform float uImpact;
  uniform float uDamage;
  uniform float uSuppression;
  uniform float uIrMode;
  uniform float uBlurCount;
  uniform vec2 uTexelSize;

  // Up to 32 real-time censorship capsules:
  // uBlurSegK  = vec4(u1, v1, u2, v2)
  // uBlurMetaK = vec4(r1, r2, mode, 0.0) where mode: 0 = off, 1 = face privacy, 2 = translucent optical graphic blur
  uniform vec4 uBlurSeg0;
  uniform vec4 uBlurSeg1;
  uniform vec4 uBlurSeg2;
  uniform vec4 uBlurSeg3;
  uniform vec4 uBlurSeg4;
  uniform vec4 uBlurSeg5;
  uniform vec4 uBlurSeg6;
  uniform vec4 uBlurSeg7;
  uniform vec4 uBlurSeg8;
  uniform vec4 uBlurSeg9;
  uniform vec4 uBlurSeg10;
  uniform vec4 uBlurSeg11;
  uniform vec4 uBlurSeg12;
  uniform vec4 uBlurSeg13;
  uniform vec4 uBlurSeg14;
  uniform vec4 uBlurSeg15;
  uniform vec4 uBlurSeg16;
  uniform vec4 uBlurSeg17;
  uniform vec4 uBlurSeg18;
  uniform vec4 uBlurSeg19;
  uniform vec4 uBlurSeg20;
  uniform vec4 uBlurSeg21;
  uniform vec4 uBlurSeg22;
  uniform vec4 uBlurSeg23;
  uniform vec4 uBlurSeg24;
  uniform vec4 uBlurSeg25;
  uniform vec4 uBlurSeg26;
  uniform vec4 uBlurSeg27;
  uniform vec4 uBlurSeg28;
  uniform vec4 uBlurSeg29;
  uniform vec4 uBlurSeg30;
  uniform vec4 uBlurSeg31;

  uniform vec4 uBlurMeta0;
  uniform vec4 uBlurMeta1;
  uniform vec4 uBlurMeta2;
  uniform vec4 uBlurMeta3;
  uniform vec4 uBlurMeta4;
  uniform vec4 uBlurMeta5;
  uniform vec4 uBlurMeta6;
  uniform vec4 uBlurMeta7;
  uniform vec4 uBlurMeta8;
  uniform vec4 uBlurMeta9;
  uniform vec4 uBlurMeta10;
  uniform vec4 uBlurMeta11;
  uniform vec4 uBlurMeta12;
  uniform vec4 uBlurMeta13;
  uniform vec4 uBlurMeta14;
  uniform vec4 uBlurMeta15;
  uniform vec4 uBlurMeta16;
  uniform vec4 uBlurMeta17;
  uniform vec4 uBlurMeta18;
  uniform vec4 uBlurMeta19;
  uniform vec4 uBlurMeta20;
  uniform vec4 uBlurMeta21;
  uniform vec4 uBlurMeta22;
  uniform vec4 uBlurMeta23;
  uniform vec4 uBlurMeta24;
  uniform vec4 uBlurMeta25;
  uniform vec4 uBlurMeta26;
  uniform vec4 uBlurMeta27;
  uniform vec4 uBlurMeta28;
  uniform vec4 uBlurMeta29;
  uniform vec4 uBlurMeta30;
  uniform vec4 uBlurMeta31;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  vec2 distortUV(vec2 uv, float k) {
    vec2 centered = uv - 0.5;
    vec2 aspectPos = vec2(centered.x * uAspect, centered.y);
    float r2 = dot(aspectPos, aspectPos);
    float edgeScale = 1.0 / (1.0 + k * (0.25 * uAspect * uAspect + 0.25) * 0.42);
    float factor = (1.0 + k * r2 + (k * 0.35) * r2 * r2) * edgeScale;
    return centered * factor + 0.5;
  }

  vec3 acesToneGrade(vec3 x) {
    float a = 2.51;
    float b = 0.03;
    float c = 2.43;
    float d = 0.59;
    float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
  }

  void evalBlurCapsule(
    vec2 uv,
    vec4 seg,
    vec4 meta,
    inout float faceMask,
    inout float faceR,
    inout float faceStrength,
    inout float bodyMask,
    inout float bodyR,
    inout float bodyStrength
  ) {
    float str = clamp(meta.w, 0.0, 1.0);
    if (meta.z < 0.5 || str <= 0.01) return;
    vec2 p1 = seg.xy;
    vec2 p2 = seg.zw;
    vec2 pa = (uv - p1) * vec2(uAspect, 1.0);
    vec2 ba = (p2 - p1) * vec2(uAspect, 1.0);
    float baLenSq = dot(ba, ba);
    float h = baLenSq > 0.000001 ? clamp(dot(pa, ba) / baLenSq, 0.0, 1.0) : 0.0;
    float dist = length(pa - ba * h);
    float r = mix(meta.x, meta.y, h);
    if (dist >= r) return;

    if (meta.z < 1.5) {
      float m = smoothstep(r, r * 0.35, dist) * str;
      if (m > faceMask) {
        faceMask = m;
        faceR = max(faceR, r);
        faceStrength = max(faceStrength, str);
      }
    } else {
      // Hold full coverage out to ~62% of expanded radius so blood/limb rims never leak unblurred
      float m = smoothstep(r, r * 0.62, dist) * str;
      if (m > bodyMask) {
        bodyMask = m;
        bodyR = max(bodyR, r);
        bodyStrength = max(bodyStrength, str);
      }
    }
  }

  // Live face privacy mosaic (5-tap frosted anonymity, attenuated by distance)
  vec3 applyFacePrivacyBlur(vec2 uv, float r, float mask, float strength, vec3 baseColor) {
    float scaleStr = mix(0.22, 1.0, strength);
    float block = clamp(r * 0.28, 0.0022, 0.015) * scaleStr;
    vec2 asp = vec2(1.0 / max(uAspect, 0.5), 1.0);
    vec2 blockGrid = vec2(block * asp.x, block);
    vec2 qUV = (floor(uv / blockGrid) + 0.5) * blockGrid;
    float spread = clamp(r * 0.38, 0.0025, 0.022) * scaleStr;

    vec3 acc = texture2D(textureSampler, clamp(qUV, 0.002, 0.998)).rgb * 0.28;
    acc += texture2D(textureSampler, clamp(qUV + vec2(spread, spread * 0.65) * asp, 0.002, 0.998)).rgb * 0.18;
    acc += texture2D(textureSampler, clamp(qUV + vec2(-spread, spread * 0.65) * asp, 0.002, 0.998)).rgb * 0.18;
    acc += texture2D(textureSampler, clamp(qUV + vec2(spread * 0.65, -spread) * asp, 0.002, 0.998)).rgb * 0.18;
    acc += texture2D(textureSampler, clamp(qUV + vec2(-spread * 0.65, -spread) * asp, 0.002, 0.998)).rgb * 0.18;

    float blurLuma = dot(acc, vec3(0.299, 0.587, 0.114));
    vec3 frosted = mix(acc, vec3(blurLuma * 0.94), 0.18);
    return mix(baseColor, frosted, mask * 0.92);
  }

  // Translucent optical frosted-glass censorship blur (attenuates with distance so far enemies stay visible)
  vec3 applyGraphicBodyBlur(vec2 uv, float r, float mask, float strength, vec3 baseColor) {
    float spread = clamp(r * 0.19, 0.0025, 0.017) * mix(0.22, 1.0, strength);
    vec2 asp = vec2(1.0 / max(uAspect, 0.5), 1.0);
    float jitter = (hash12(gl_FragCoord.xy) - 0.5) * 0.22;
    vec2 jOff = vec2(jitter, -jitter) * spread * asp;
    vec2 sUV = clamp(uv + jOff, 0.002, 0.998);

    vec3 acc = texture2D(textureSampler, sUV).rgb * 0.24;
    acc += texture2D(textureSampler, clamp(sUV + vec2(spread * 0.78, spread * 0.54) * asp, 0.002, 0.998)).rgb * 0.19;
    acc += texture2D(textureSampler, clamp(sUV + vec2(-spread * 0.78, spread * 0.54) * asp, 0.002, 0.998)).rgb * 0.19;
    acc += texture2D(textureSampler, clamp(sUV + vec2(spread * 0.54, -spread * 0.78) * asp, 0.002, 0.998)).rgb * 0.19;
    acc += texture2D(textureSampler, clamp(sUV + vec2(-spread * 0.54, -spread * 0.78) * asp, 0.002, 0.998)).rgb * 0.19;

    // Gentle frosted diffusion: keep silhouette, uniform folds, mud contrast & realistic dark arterial blood tone visible
    float lumaB = dot(acc, vec3(0.299, 0.587, 0.114));
    vec3 naturalBlur = mix(vec3(lumaB), acc, 1.04);
    return mix(baseColor, clamp(naturalBlur, 0.0, 1.0), mask * 0.72);
  }

  void main(void) {
    vec2 baseUV = distortUV(vUV, uDistortion);

    if (baseUV.x < 0.001 || baseUV.x > 0.999 || baseUV.y < 0.001 || baseUV.y > 0.999) {
      gl_FragColor = vec4(0.012, 0.012, 0.015, 1.0);
      return;
    }

    vec2 centered = vUV - 0.5;
    vec2 aspectCentered = vec2(centered.x * uAspect, centered.y);
    float distSq = dot(aspectCentered, aspectCentered);
    float dist = sqrt(distSq);

    // 1. Radial Chromatic Aberration + sprint/impact/suppression peripheral micro-smear
    float caOffset =
      (0.0014 + 0.0095 * uChromatic) * distSq +
      (uImpact * 0.0045 + uSuppression * 0.0075 + uDamage * 0.006) * dist;
    vec2 dir = normalize(centered + vec2(0.00001));

    vec2 uvR = clamp(baseUV + dir * caOffset, 0.001, 0.999);
    vec2 uvB = clamp(baseUV - dir * caOffset, 0.001, 0.999);

    float r = texture2D(textureSampler, uvR).r;
    float g = texture2D(textureSampler, baseUV).g;
    float b = texture2D(textureSampler, uvB).b;
    vec3 color = vec3(r, g, b);

    // 2. 2-tap diagonal CMOS sharpening (half texture bandwidth of 4-tap cross)
    vec2 step1 = uTexelSize * 1.1;
    vec2 step2 = uTexelSize * 5.2;
    vec3 n1 = texture2D(textureSampler, clamp(baseUV + step1, 0.001, 0.999)).rgb;
    vec3 n2 = texture2D(textureSampler, clamp(baseUV - step1, 0.001, 0.999)).rgb;
    vec3 sharpAvg = (n1 + n2) * 0.5;
    color += clamp(color - sharpAvg, vec3(-0.18), vec3(0.18)) * 0.34;

    // 2b. Unified seamless censorship pass with dynamic uBlurCount early-out
    float faceMask = 0.0;
    float faceR = 0.0;
    float faceStrength = 0.0;
    float bodyMask = 0.0;
    float bodyR = 0.0;
    float bodyStrength = 0.0;
    if (uBlurCount > 0.5) {
      evalBlurCapsule(baseUV, uBlurSeg0, uBlurMeta0, faceMask, faceR, faceStrength, bodyMask, bodyR, bodyStrength);
      evalBlurCapsule(baseUV, uBlurSeg1, uBlurMeta1, faceMask, faceR, faceStrength, bodyMask, bodyR, bodyStrength);
      evalBlurCapsule(baseUV, uBlurSeg2, uBlurMeta2, faceMask, faceR, faceStrength, bodyMask, bodyR, bodyStrength);
      evalBlurCapsule(baseUV, uBlurSeg3, uBlurMeta3, faceMask, faceR, faceStrength, bodyMask, bodyR, bodyStrength);
      if (uBlurCount > 4.5) {
        evalBlurCapsule(baseUV, uBlurSeg4, uBlurMeta4, faceMask, faceR, faceStrength, bodyMask, bodyR, bodyStrength);
        evalBlurCapsule(baseUV, uBlurSeg5, uBlurMeta5, faceMask, faceR, faceStrength, bodyMask, bodyR, bodyStrength);
        evalBlurCapsule(baseUV, uBlurSeg6, uBlurMeta6, faceMask, faceR, faceStrength, bodyMask, bodyR, bodyStrength);
        evalBlurCapsule(baseUV, uBlurSeg7, uBlurMeta7, faceMask, faceR, faceStrength, bodyMask, bodyR, bodyStrength);
        if (uBlurCount > 8.5) {
          evalBlurCapsule(baseUV, uBlurSeg8, uBlurMeta8, faceMask, faceR, faceStrength, bodyMask, bodyR, bodyStrength);
          evalBlurCapsule(baseUV, uBlurSeg9, uBlurMeta9, faceMask, faceR, faceStrength, bodyMask, bodyR, bodyStrength);
          evalBlurCapsule(baseUV, uBlurSeg10, uBlurMeta10, faceMask, faceR, faceStrength, bodyMask, bodyR, bodyStrength);
          evalBlurCapsule(baseUV, uBlurSeg11, uBlurMeta11, faceMask, faceR, faceStrength, bodyMask, bodyR, bodyStrength);
          if (uBlurCount > 12.5) {
            evalBlurCapsule(baseUV, uBlurSeg12, uBlurMeta12, faceMask, faceR, faceStrength, bodyMask, bodyR, bodyStrength);
            evalBlurCapsule(baseUV, uBlurSeg13, uBlurMeta13, faceMask, faceR, faceStrength, bodyMask, bodyR, bodyStrength);
            evalBlurCapsule(baseUV, uBlurSeg14, uBlurMeta14, faceMask, faceR, faceStrength, bodyMask, bodyR, bodyStrength);
            evalBlurCapsule(baseUV, uBlurSeg15, uBlurMeta15, faceMask, faceR, faceStrength, bodyMask, bodyR, bodyStrength);
            if (uBlurCount > 16.5) {
              evalBlurCapsule(baseUV, uBlurSeg16, uBlurMeta16, faceMask, faceR, faceStrength, bodyMask, bodyR, bodyStrength);
              evalBlurCapsule(baseUV, uBlurSeg17, uBlurMeta17, faceMask, faceR, faceStrength, bodyMask, bodyR, bodyStrength);
              evalBlurCapsule(baseUV, uBlurSeg18, uBlurMeta18, faceMask, faceR, faceStrength, bodyMask, bodyR, bodyStrength);
              evalBlurCapsule(baseUV, uBlurSeg19, uBlurMeta19, faceMask, faceR, faceStrength, bodyMask, bodyR, bodyStrength);
              if (uBlurCount > 20.5) {
                evalBlurCapsule(baseUV, uBlurSeg20, uBlurMeta20, faceMask, faceR, faceStrength, bodyMask, bodyR, bodyStrength);
                evalBlurCapsule(baseUV, uBlurSeg21, uBlurMeta21, faceMask, faceR, faceStrength, bodyMask, bodyR, bodyStrength);
                evalBlurCapsule(baseUV, uBlurSeg22, uBlurMeta22, faceMask, faceR, faceStrength, bodyMask, bodyR, bodyStrength);
                evalBlurCapsule(baseUV, uBlurSeg23, uBlurMeta23, faceMask, faceR, faceStrength, bodyMask, bodyR, bodyStrength);
                if (uBlurCount > 24.5) {
                  evalBlurCapsule(baseUV, uBlurSeg24, uBlurMeta24, faceMask, faceR, faceStrength, bodyMask, bodyR, bodyStrength);
                  evalBlurCapsule(baseUV, uBlurSeg25, uBlurMeta25, faceMask, faceR, faceStrength, bodyMask, bodyR, bodyStrength);
                  evalBlurCapsule(baseUV, uBlurSeg26, uBlurMeta26, faceMask, faceR, faceStrength, bodyMask, bodyR, bodyStrength);
                  evalBlurCapsule(baseUV, uBlurSeg27, uBlurMeta27, faceMask, faceR, faceStrength, bodyMask, bodyR, bodyStrength);
                  if (uBlurCount > 28.5) {
                    evalBlurCapsule(baseUV, uBlurSeg28, uBlurMeta28, faceMask, faceR, faceStrength, bodyMask, bodyR, bodyStrength);
                    evalBlurCapsule(baseUV, uBlurSeg29, uBlurMeta29, faceMask, faceR, faceStrength, bodyMask, bodyR, bodyStrength);
                    evalBlurCapsule(baseUV, uBlurSeg30, uBlurMeta30, faceMask, faceR, faceStrength, bodyMask, bodyR, bodyStrength);
                    evalBlurCapsule(baseUV, uBlurSeg31, uBlurMeta31, faceMask, faceR, faceStrength, bodyMask, bodyR, bodyStrength);
                  }
                }
              }
            }
          }
        }
      }

      if (bodyMask > 0.004) {
        color = applyGraphicBodyBlur(baseUV, bodyR, bodyMask, bodyStrength, color);
      }
      if (faceMask > 0.004) {
        color = applyFacePrivacyBlur(baseUV, faceR, faceMask, faceStrength, color);
      }
    }

    // Subtle overcast highlight bloom/halation (2 diagonal taps)
    if (max(color.r, max(color.g, color.b)) > 0.50) {
      vec3 b1 = texture2D(textureSampler, clamp(baseUV + step2, 0.001, 0.999)).rgb;
      vec3 b2 = texture2D(textureSampler, clamp(baseUV - step2, 0.001, 0.999)).rgb;
      vec3 haloAvg = (b1 + b2) * 0.5;
      float haloLuma = dot(haloAvg, vec3(0.299, 0.587, 0.114));
      vec3 bloom = max(haloAvg - vec3(0.64), vec3(0.0)) * smoothstep(0.60, 0.93, haloLuma);
      color += bloom * 0.24;
    }

    // 3. Bleak desaturated tactical bodycam color grade with realistic shadow depth
    float luma = dot(color, vec3(0.299, 0.587, 0.114));
    vec3 desaturated = mix(vec3(luma), color, 0.76);
    vec3 shadowGrade = mix(vec3(0.91, 0.94, 0.99), vec3(1.02, 1.00, 0.96), smoothstep(0.10, 0.72, luma));
    color = desaturated * shadowGrade;
    color = pow(max(color, vec3(0.0)), vec3(1.07));
    color = acesToneGrade(color * 1.15);

    if (uIrMode > 0.01) {
      float irLuma = dot(color, vec3(0.25, 0.65, 0.10));
      vec3 irColor = vec3(irLuma * 0.85, irLuma * 0.97, irLuma * 0.89);
      irColor = pow(irColor, vec3(0.86)) * 1.16;
      color = mix(color, irColor, uIrMode);
    }

    // 4. Shadow-weighted CMOS sensor grain
    float noise = hash12(gl_FragCoord.xy + vec2(fract(uTime * 19.37) * 512.0, fract(uTime * 7.13) * 512.0)) - 0.5;
    float shadowWeight = mix(1.50, 0.38, clamp(luma, 0.0, 1.0));
    float grainStrength = (0.013 + uGrain * 0.068) * shadowWeight * (1.0 + uIrMode * 0.65);
    color += noise * grainStrength;

    float scan = sin(vUV.y * 720.0 + uTime * 12.0) * 0.003 * (0.3 + uGrain * 0.7);
    color -= scan;

    // 5. Optical lens housing vignette + adrenaline/wound blood shock
    float vigRadius = length(aspectCentered * vec2(0.84, 1.0));
    float vignetteFactor = smoothstep(0.38, 1.14, vigRadius);
    float vigDarken = 1.0 - vignetteFactor * (0.32 + uVignette * 0.56 + uSuppression * 0.24);
    color *= clamp(vigDarken, 0.07, 1.0);

    if (uDamage > 0.01) {
      float edgeMask = smoothstep(0.28, 1.02, vigRadius) * clamp(uDamage, 0.0, 1.0);
      color = mix(color, vec3(0.42, 0.02, 0.02), edgeMask * 0.62);
      float pulse = 0.5 + 0.5 * sin(uTime * 7.5);
      color *= 1.0 - edgeMask * 0.22 * pulse;
    }

    gl_FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
  }
`;

export interface BodycamPostProcessHandle {
  postProcess: PostProcess;
  update: (
    timeSec: number,
    impactAmount: number,
    config: OpticsConfig,
    faceBlurs?: FaceBlurBox[],
    damageAmount?: number,
    suppressionAmount?: number
  ) => void;
  dispose: () => void;
}

const EMPTY_BLUR: FaceBlurBox = { u: 0, v: 0, u2: 0, v2: 0, radius: 0, radius2: 0, active: 0, strength: 0 };
const BLUR_SLOT_COUNT = 32;
const BLUR_SEG_UNIFORMS = Array.from({ length: BLUR_SLOT_COUNT }, (_, i) => `uBlurSeg${i}`);
const BLUR_META_UNIFORMS = Array.from({ length: BLUR_SLOT_COUNT }, (_, i) => `uBlurMeta${i}`);

export function createBodycamPostProcess(
  camera: Camera,
  scene: Scene,
  initialConfig: OpticsConfig
): BodycamPostProcessHandle {
  Effect.ShadersStore['bodycamFragmentShader'] = BODYCAM_FRAGMENT_SHADER;

  let currentTime = 0;
  let currentImpact = 0;
  let currentDamage = 0;
  let currentSuppression = 0;
  let activeConfig = initialConfig;
  let activeBlurs: FaceBlurBox[] = [];

  const postProcess = new PostProcess(
    'bodycamOptics',
    'bodycam',
    [
      'uTime',
      'uAspect',
      'uDistortion',
      'uChromatic',
      'uGrain',
      'uVignette',
      'uImpact',
      'uDamage',
      'uSuppression',
      'uIrMode',
      'uBlurCount',
      'uTexelSize',
      ...BLUR_SEG_UNIFORMS,
      ...BLUR_META_UNIFORMS,
    ],
    null,
    1.0,
    camera,
    undefined,
    scene.getEngine()
  );

  postProcess.onApply = (effect) => {
    const engine = scene.getEngine();
    const w = Math.max(1, engine.getRenderWidth());
    const h = Math.max(1, engine.getRenderHeight());
    const blurCount = Math.min(BLUR_SLOT_COUNT, activeBlurs.length);
    const uploadLimit = blurCount === 0 ? 0 : Math.min(BLUR_SLOT_COUNT, Math.ceil(blurCount / 4) * 4);

    effect.setFloat('uTime', currentTime);
    effect.setFloat('uAspect', w / h);
    effect.setFloat('uDistortion', activeConfig.lensDistortion * 1.45);
    effect.setFloat('uChromatic', activeConfig.chromaticAberration);
    effect.setFloat('uGrain', activeConfig.sensorGrain);
    effect.setFloat('uVignette', activeConfig.vignette);
    effect.setFloat('uImpact', currentImpact);
    effect.setFloat('uDamage', currentDamage);
    effect.setFloat('uSuppression', currentSuppression);
    effect.setFloat('uIrMode', activeConfig.irNightMode ? 1.0 : 0.0);
    effect.setFloat('uBlurCount', blurCount);
    effect.setFloat2('uTexelSize', 1.0 / w, 1.0 / h);

    for (let i = 0; i < uploadLimit; i++) {
      const b = activeBlurs[i] ?? EMPTY_BLUR;
      const u2 = b.u2 ?? b.u;
      const v2 = b.v2 ?? b.v;
      const r2 = b.radius2 ?? b.radius;
      const strength = b.strength ?? 1.0;
      effect.setFloat4(BLUR_SEG_UNIFORMS[i], b.u, b.v, u2, v2);
      effect.setFloat4(BLUR_META_UNIFORMS[i], b.radius, r2, b.active, strength);
    }
  };

  return {
    postProcess,
    update(
      timeSec: number,
      impactAmount: number,
      config: OpticsConfig,
      faceBlurs?: FaceBlurBox[],
      damageAmount = 0,
      suppressionAmount = 0
    ) {
      currentTime = timeSec;
      currentImpact = impactAmount;
      currentDamage = damageAmount;
      currentSuppression = suppressionAmount;
      activeConfig = config;
      if (faceBlurs) {
        activeBlurs = faceBlurs;
      }
    },
    dispose() {
      postProcess.dispose(camera);
    },
  };
}
