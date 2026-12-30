import { Camera, Effect, PostProcess, Scene, Texture } from '@babylonjs/core';
import '@babylonjs/core/Rendering/depthRendererSceneComponent';
import {
  detectTouchDevice,
  type FaceBlurBox,
  type LaserGlareState,
  type OpticsConfig,
} from '../types/bodycam';

const BODYCAM_FRAGMENT_SHADER = `
  varying vec2 vUV;
  uniform sampler2D textureSampler;
  #ifdef HAS_DEPTH
    uniform sampler2D uDepthSampler;
  #endif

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
  uniform float uCamMaxZ;
  uniform float uQualityLevel;
  uniform float uUseDepth;
  uniform vec2 uTexelSize;
  uniform float uMenuBlur;
  uniform float uDeathBlur;
  uniform float uEyelidClose;
  uniform vec4 uTabletBounds;
  uniform vec2 uLaserGlarePos;
  uniform float uLaserGlareIntensity;

  // Up to 8 oriented rectangular eye-censor bars:
  // uBlurSegK  = vec4(u1, v1, u2, v2) endpoints across enemy eye line
  // uBlurMetaK = vec4(halfH, halfH, active, strength)
  uniform vec4 uBlurSeg0;
  uniform vec4 uBlurSeg1;
  uniform vec4 uBlurSeg2;
  uniform vec4 uBlurSeg3;
  uniform vec4 uBlurSeg4;
  uniform vec4 uBlurSeg5;
  uniform vec4 uBlurSeg6;
  uniform vec4 uBlurSeg7;

  uniform vec4 uBlurMeta0;
  uniform vec4 uBlurMeta1;
  uniform vec4 uBlurMeta2;
  uniform vec4 uBlurMeta3;
  uniform vec4 uBlurMeta4;
  uniform vec4 uBlurMeta5;
  uniform vec4 uBlurMeta6;
  uniform vec4 uBlurMeta7;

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

  void evalEyeCensorRect(
    vec2 uv,
    vec4 seg,
    vec4 meta,
    inout float eyeMask,
    inout vec2 eyeP1,
    inout vec2 eyeDir,
    inout float eyeLen,
    inout float eyeHalfH,
    inout float eyeStrength
  ) {
    float str = clamp(meta.w, 0.0, 1.0);
    if (meta.z < 0.5 || str <= 0.01) return;

    vec2 aspScale = vec2(uAspect, 1.0);
    vec2 p1 = seg.xy * aspScale;
    vec2 p2 = seg.zw * aspScale;
    vec2 ba = p2 - p1;
    float baLen = length(ba);
    if (baLen < 0.0001) return;

    vec2 dir = ba / baLen;
    vec2 perpDir = vec2(-dir.y, dir.x);
    vec2 pa = uv * aspScale - p1;

    float along = dot(pa, dir);
    float perp = abs(dot(pa, perpDir));
    float halfH = max(meta.x, 0.0005);

    float dAlong = max(-along, along - baLen);
    float dPerp = perp - halfH;
    float rectDist = max(dAlong, dPerp);
    float aa = max(uTexelSize.y * 1.15, 0.0004);
    float m = (1.0 - smoothstep(-aa, aa, rectDist)) * str;

    if (m > eyeMask) {
      eyeMask = m;
      eyeP1 = p1;
      eyeDir = dir;
      eyeLen = baLen;
      eyeHalfH = halfH;
      eyeStrength = str;
    }
  }

  // Strong oriented rectangular mosaic censor across enemy eye strip
  vec3 applyStrongEyeCensor(
    vec2 uv,
    vec2 p1,
    vec2 dir,
    float baLen,
    float halfH,
    float mask,
    float strength,
    vec3 baseColor
  ) {
    vec2 aspScale = vec2(uAspect, 1.0);
    vec2 perpDir = vec2(-dir.y, dir.x);
    vec2 pa = uv * aspScale - p1;
    float along = dot(pa, dir);
    float perp = dot(pa, perpDir);

    float cellH = max(halfH * 0.62, 0.0014);
    float cellW = cellH * 1.12;
    float qAlong = (floor(along / cellW) + 0.5) * cellW;
    float qPerp = (floor(perp / cellH) + 0.5) * cellH;
    qAlong = clamp(qAlong, cellW * 0.35, max(cellW * 0.35, baLen - cellW * 0.35));
    qPerp = clamp(qPerp, -halfH * 0.70, halfH * 0.70);

    vec2 qUV = (p1 + dir * qAlong + perpDir * qPerp) / aspScale;
    vec2 spread = vec2(cellW * 0.40 / max(uAspect, 0.5), cellH * 0.40);

    vec3 acc = texture2D(textureSampler, clamp(qUV, 0.002, 0.998)).rgb * 0.32;
    acc += texture2D(textureSampler, clamp(qUV + vec2(spread.x, spread.y), 0.002, 0.998)).rgb * 0.17;
    acc += texture2D(textureSampler, clamp(qUV + vec2(-spread.x, spread.y), 0.002, 0.998)).rgb * 0.17;
    acc += texture2D(textureSampler, clamp(qUV + vec2(spread.x, -spread.y), 0.002, 0.998)).rgb * 0.17;
    acc += texture2D(textureSampler, clamp(qUV + vec2(-spread.x, -spread.y), 0.002, 0.998)).rgb * 0.17;

    float tileLuma = dot(acc, vec3(0.299, 0.587, 0.114));
    float cellNoise = hash12(floor(vec2(along / cellW, perp / cellH)) + vec2(4.3, 11.7));
    vec3 darkBlock = mix(acc * 0.46, vec3(tileLuma * 0.36), 0.62) * (0.82 + 0.32 * cellNoise);
    return mix(baseColor, clamp(darkBlock, 0.0, 1.0), clamp(mask, 0.0, 1.0));
  }

  void main(void) {
    // Subtle rolling-shutter horizontal skew on violent chest recoil, close shots & explosions
    vec2 shutterUV = vUV;
    if (uImpact > 0.015) {
      float band = sin(vUV.y * 84.0 + uTime * 72.0);
      shutterUV.x += band * uImpact * 0.0026;
    }
    vec2 baseUV = distortUV(shutterUV, uDistortion);

    if (baseUV.x < 0.001 || baseUV.x > 0.999 || baseUV.y < 0.001 || baseUV.y > 0.999) {
      gl_FragColor = vec4(0.012, 0.012, 0.015, 1.0);
      return;
    }

    vec2 centered = vUV - 0.5;
    vec2 aspectCentered = vec2(centered.x * uAspect, centered.y);
    float distSq = dot(aspectCentered, aspectCentered);
    float dist = sqrt(distSq);

    // Sample linear scene depth so close-up enemies render crisp/clean and fade into gritty bodycam look with distance
    float farT = 0.25;
    float farSoftT = 0.0;
    float depthM = 12.0;
    #ifdef HAS_DEPTH
      if (uUseDepth > 0.5) {
        float depthNorm = clamp(texture2D(uDepthSampler, baseUV).r, 0.0, 1.0);
        depthM = depthNorm * uCamMaxZ;
        farT = smoothstep(20.0, 62.0, depthM);
        farSoftT = 0.0;
      }
    #endif

    vec3 color;
    if (uQualityLevel < -0.5 && uImpact < 0.05 && uDamage < 0.05) {
      // Mobile performance mode: single texture fetch saves 2/3 of screen bandwidth on Adreno 610 / low-end GPUs
      color = texture2D(textureSampler, baseUV).rgb;
    } else {
      // 1. Radial Chromatic Aberration (tamed across range for razor-sharp distant soldiers)
      float caDepthScale = mix(0.24, 0.58, farT);
      float caOffset =
        (0.0010 + 0.0070 * uChromatic) * distSq * caDepthScale +
        (uImpact * 0.0045 + uSuppression * 0.0075 + uDamage * 0.006) * dist;
      vec2 dir = normalize(centered + vec2(0.00001));

      vec2 uvR = clamp(baseUV + dir * caOffset, 0.001, 0.999);
      vec2 uvB = clamp(baseUV - dir * caOffset, 0.001, 0.999);

      float r = texture2D(textureSampler, uvR).r;
      float g = texture2D(textureSampler, baseUV).g;
      float b = texture2D(textureSampler, uvB).b;
      color = vec3(r, g, b);
    }

    // 1b. Optical Focus Bokeh when operator raises tactical tablet menu in front of bodycam
    if (uMenuBlur > 0.01) {
      float bgMask = uMenuBlur;
      if (uUseDepth > 0.5) {
        #ifdef HAS_DEPTH
          bgMask *= smoothstep(0.44, 0.96, depthM);
        #endif
      } else {
        vec2 boxCenter = (uTabletBounds.xy + uTabletBounds.zw) * 0.5;
        vec2 boxHalf = max(vec2(0.05), (uTabletBounds.zw - uTabletBounds.xy) * 0.5 + vec2(0.06, 0.08));
        vec2 rel = abs(vUV - boxCenter) - boxHalf;
        float outsideDist = length(max(rel, vec2(0.0)));
        bgMask *= smoothstep(0.0, 0.08, outsideDist);
      }
      if (bgMask > 0.01) {
        if (uQualityLevel < -0.5) {
          vec2 bRad = uTexelSize * 6.5 * bgMask;
          vec3 bSum = color * 0.40;
          bSum += texture2D(textureSampler, clamp(baseUV + vec2(bRad.x, bRad.y), 0.002, 0.998)).rgb * 0.15;
          bSum += texture2D(textureSampler, clamp(baseUV + vec2(-bRad.x, bRad.y), 0.002, 0.998)).rgb * 0.15;
          bSum += texture2D(textureSampler, clamp(baseUV + vec2(bRad.x, -bRad.y), 0.002, 0.998)).rgb * 0.15;
          bSum += texture2D(textureSampler, clamp(baseUV + vec2(-bRad.x, -bRad.y), 0.002, 0.998)).rgb * 0.15;
          color = bSum * (1.0 - 0.24 * bgMask);
        } else {
          vec2 blurRad = vec2(uTexelSize.x * 13.5, uTexelSize.y * 13.5) * bgMask;
          vec3 bokehSum = color;
          float wSum = 1.0;
          for (int i = 0; i < 12; i++) {
            float fi = float(i);
            float ang = fi * 2.3999632;
            float rad = sqrt((fi + 0.5) / 12.0);
            vec2 tapOffset = vec2(cos(ang), sin(ang)) * rad * blurRad;
            vec2 tapUV = clamp(baseUV + tapOffset, 0.002, 0.998);
            float tapWeight = 1.0;
            #ifdef HAS_DEPTH
              if (uUseDepth > 0.5) {
                float tapDepth = clamp(texture2D(uDepthSampler, tapUV).r, 0.0, 1.0) * uCamMaxZ;
                tapWeight = smoothstep(0.42, 0.72, tapDepth);
              }
            #endif
            bokehSum += texture2D(textureSampler, tapUV).rgb * tapWeight;
            wSum += tapWeight;
          }
          color = bokehSum / max(1.0, wSum);
          color *= 1.0 - 0.24 * bgMask;
        }
      }
    }

    // 2. Graphics Quality & DLSS 5 Neural-style RCAS Edge Reconstruction + Filmic Bloom
    vec2 step1 = uTexelSize * 1.05;
    vec2 step2 = uTexelSize * 5.2;
    if (uDeathBlur < 0.35 && uQualityLevel >= 1.5) {
      vec3 cN = texture2D(textureSampler, clamp(baseUV + vec2(0.0, uTexelSize.y), 0.001, 0.999)).rgb;
      vec3 cS = texture2D(textureSampler, clamp(baseUV - vec2(0.0, uTexelSize.y), 0.001, 0.999)).rgb;
      vec3 cE = texture2D(textureSampler, clamp(baseUV + vec2(uTexelSize.x, 0.0), 0.001, 0.999)).rgb;
      vec3 cW = texture2D(textureSampler, clamp(baseUV - vec2(uTexelSize.x, 0.0), 0.001, 0.999)).rgb;
      vec3 crossAvg = (cN + cS + cE + cW) * 0.25;

      vec3 minNb = min(color, min(min(cN, cS), min(cE, cW)));
      vec3 maxNb = max(color, max(max(cN, cS), max(cE, cW)));
      float edgeContrast = length(maxNb - minNb);

      if (uQualityLevel >= 3.5) {
        // DLSS 5 Max: 8-tap directional sub-pixel anti-aliasing + RCAS contrast-adaptive sharpening
        vec3 cNE = texture2D(textureSampler, clamp(baseUV + uTexelSize * 0.85, 0.001, 0.999)).rgb;
        vec3 cSW = texture2D(textureSampler, clamp(baseUV - uTexelSize * 0.85, 0.001, 0.999)).rgb;
        vec3 cNW = texture2D(textureSampler, clamp(baseUV + vec2(-uTexelSize.x, uTexelSize.y) * 0.85, 0.001, 0.999)).rgb;
        vec3 cSE = texture2D(textureSampler, clamp(baseUV + vec2(uTexelSize.x, -uTexelSize.y) * 0.85, 0.001, 0.999)).rgb;
        vec3 diagAvg = (cNE + cSW + cNW + cSE) * 0.25;

        // Directional edge alignment reduces stair-stepping on oblique trenches, wires & gear
        float dirH = dot(abs(cN - cS), vec3(0.333));
        float dirV = dot(abs(cE - cW), vec3(0.333));
        vec3 aaBlend = mix((cE + cW) * 0.5, (cN + cS) * 0.5, step(dirH, dirV));
        float aliasWeight = smoothstep(0.08, 0.42, edgeContrast) * 0.24;
        color = mix(color, mix(crossAvg, aaBlend, 0.55), aliasWeight);

        // Dual-band RCAS crisp detail reconstruction without halo ringing
        vec3 wideAvg = crossAvg * 0.62 + diagAvg * 0.38;
        float rcasGain = mix(0.86, 0.52, smoothstep(0.05, 0.35, edgeContrast)) * mix(1.0, 0.92, farT);
        vec3 rcasDetail = clamp(color - wideAvg, vec3(-0.22), vec3(0.22)) * rcasGain;
        color = clamp(color + rcasDetail, minNb * 0.92, maxNb * 1.08);
      } else {
        float sharpAmt = (uQualityLevel >= 2.5 ? 0.72 : 0.58) * mix(1.0, 0.92, farT);
        float antiRing = mix(1.0, 0.50, smoothstep(0.12, 0.48, edgeContrast));
        color += clamp(color - crossAvg, vec3(-0.19), vec3(0.19)) * sharpAmt * antiRing;
      }
    } else if (uDeathBlur < 0.35 && uQualityLevel >= 0.5) {
      vec3 n1 = texture2D(textureSampler, clamp(baseUV + step1, 0.001, 0.999)).rgb;
      vec3 n2 = texture2D(textureSampler, clamp(baseUV - step1, 0.001, 0.999)).rgb;
      vec3 sharpAvg = (n1 + n2) * 0.5;
      float sharpAmt = mix(0.50, 0.42, farT);
      color += clamp(color - sharpAvg, vec3(-0.16), vec3(0.16)) * sharpAmt;
    }

    // Subtle screen-space depth contact AO in trench crevices, craters & gear (Ultra / DLSS 5)
    #ifdef HAS_DEPTH
      if (uUseDepth > 0.5 && uQualityLevel >= 2.5 && depthM < 28.0) {
        vec2 aoStep = uTexelSize * (uQualityLevel >= 3.5 ? 2.6 : 2.0);
        float d1 = clamp(texture2D(uDepthSampler, clamp(baseUV + vec2(aoStep.x, 0.0), 0.001, 0.999)).r, 0.0, 1.0) * uCamMaxZ;
        float d2 = clamp(texture2D(uDepthSampler, clamp(baseUV - vec2(aoStep.x, 0.0), 0.001, 0.999)).r, 0.0, 1.0) * uCamMaxZ;
        float d3 = clamp(texture2D(uDepthSampler, clamp(baseUV + vec2(0.0, aoStep.y), 0.001, 0.999)).r, 0.0, 1.0) * uCamMaxZ;
        float d4 = clamp(texture2D(uDepthSampler, clamp(baseUV - vec2(0.0, aoStep.y), 0.001, 0.999)).r, 0.0, 1.0) * uCamMaxZ;
        float occ = 0.0;
        occ += smoothstep(0.03, 0.24, depthM - d1) * (1.0 - smoothstep(0.45, 1.45, depthM - d1));
        occ += smoothstep(0.03, 0.24, depthM - d2) * (1.0 - smoothstep(0.45, 1.45, depthM - d2));
        occ += smoothstep(0.03, 0.24, depthM - d3) * (1.0 - smoothstep(0.45, 1.45, depthM - d3));
        occ += smoothstep(0.03, 0.24, depthM - d4) * (1.0 - smoothstep(0.45, 1.45, depthM - d4));
        float aoFade = 1.0 - smoothstep(10.0, 26.0, depthM);
        float aoStrength = (uQualityLevel >= 3.5 ? 0.085 : 0.060) * aoFade;
        color *= 1.0 - clamp(occ * aoStrength, 0.0, 0.30);
      }
    #endif

    // Subtle overcast highlight bloom/halation (multi-tap soft glow on Ultra / DLSS 5)
    if (uQualityLevel >= 0.5 && max(color.r, max(color.g, color.b)) > 0.48) {
      vec3 b1 = texture2D(textureSampler, clamp(baseUV + step2, 0.001, 0.999)).rgb;
      vec3 b2 = texture2D(textureSampler, clamp(baseUV - step2, 0.001, 0.999)).rgb;
      vec3 haloAvg = (b1 + b2) * 0.5;
      if (uQualityLevel >= 2.5) {
        vec2 step2Ortho = vec2(-step2.x, step2.y);
        vec3 b3 = texture2D(textureSampler, clamp(baseUV + step2Ortho, 0.001, 0.999)).rgb;
        vec3 b4 = texture2D(textureSampler, clamp(baseUV - step2Ortho, 0.001, 0.999)).rgb;
        haloAvg = (haloAvg + (b3 + b4) * 0.5) * 0.5;
      }
      float haloLuma = dot(haloAvg, vec3(0.299, 0.587, 0.114));
      vec3 bloom = max(haloAvg - vec3(0.62), vec3(0.0)) * smoothstep(0.58, 0.93, haloLuma);
      float bloomMul = uQualityLevel >= 3.5 ? 0.14 : uQualityLevel >= 2.5 ? 0.12 : 0.10;
      color += bloom * (bloomMul + 0.025 * farT);
    }

    // 2b. Real-time CMOS Auto-Exposure / AGC Pumping + Highlight-Only Lens Dust
    // Adapts smoothly when pointing at bright sky/sun vs dark trenches/indoors, and flares briefly on flashes
    float autoExp = 1.0;
    if (uQualityLevel >= 0.5) {
      vec3 e0 = texture2D(textureSampler, vec2(0.50, 0.50)).rgb;
      vec3 e1 = texture2D(textureSampler, vec2(0.32, 0.34)).rgb;
      vec3 e2 = texture2D(textureSampler, vec2(0.68, 0.34)).rgb;
      vec3 e3 = texture2D(textureSampler, vec2(0.32, 0.66)).rgb;
      vec3 e4 = texture2D(textureSampler, vec2(0.68, 0.66)).rgb;
      vec3 eAvg = e0 * 0.34 + (e1 + e2 + e3 + e4) * 0.165;
      float sceneLuma = dot(eAvg, vec3(0.299, 0.587, 0.114));
      autoExp = clamp(mix(1.18, 0.84, smoothstep(0.16, 0.62, sceneLuma)), 0.82, 1.20);

      // Subtle deterministic glass dust & micro-smudge caught STRICTLY by bright light sources/sky/flashes
      float brightGate = smoothstep(0.52, 0.95, sceneLuma + max(0.0, uImpact * 0.55));
      if (brightGate > 0.02) {
        vec2 gCell = floor(vUV * 26.0);
        vec2 gLocal = fract(vUV * 26.0) - 0.5;
        float gRnd = hash12(gCell + vec2(3.7, 9.1));
        float speck = step(0.84, gRnd) * smoothstep(0.26, 0.04, length(gLocal)) * (0.4 + 0.6 * fract(gRnd * 17.3));
        float smudge = sin(vUV.x * 11.0 + vUV.y * 5.0) * 0.5 + 0.5;
        float dustEdge = smoothstep(0.22, 0.95, dist);
        color += vec3(0.95, 0.93, 0.90) * (speck * 0.055 + smudge * 0.012) * brightGate * dustEdge;
      }
    }

    // Momentary CMOS shutter overexposure punch on gunfire / explosions
    if (uImpact > 0.01) {
      float flashLift = uImpact * uImpact * 0.16;
      color = color * (1.0 + flashLift * 1.15) + vec3(flashLift * 0.52, flashLift * 0.46, flashLift * 0.38);
    }

    // 3. Rich bodycam CMOS color matrix (cool slate shadows, slightly warm desaturated highlights)
    float luma = dot(color, vec3(0.299, 0.587, 0.114));
    vec3 desaturated = mix(vec3(luma), color, mix(0.92, 0.84, farT));
    vec3 shadowGrade = mix(vec3(0.88, 0.93, 1.00), vec3(1.03, 1.00, 0.94), smoothstep(0.10, 0.72, luma));
    color = desaturated * mix(vec3(1.0), shadowGrade, mix(0.46, 0.76, farT));
    color = pow(max(color, vec3(0.0)), vec3(mix(1.05, 1.10, farT)));
    color = acesToneGrade(color * mix(1.08, 1.06, farT) * autoExp);

    if (uIrMode > 0.01) {
      float irLuma = dot(color, vec3(0.25, 0.65, 0.10));
      vec3 irColor = vec3(irLuma * 0.85, irLuma * 0.97, irLuma * 0.89);
      irColor = pow(irColor, vec3(0.86)) * 1.16;
      color = mix(color, irColor, uIrMode);
    }

    // 4. Shadow-weighted CMOS sensor grain & scanlines (clean up close, full at distance)
    float noise = hash12(gl_FragCoord.xy + vec2(fract(uTime * 19.37) * 512.0, fract(uTime * 7.13) * 512.0)) - 0.5;
    float shadowWeight = mix(1.50, 0.38, clamp(luma, 0.0, 1.0));
    float grainDepthScale = mix(0.22, 1.0, farT);
    float grainStrength = (0.013 + uGrain * 0.068) * shadowWeight * (1.0 + uIrMode * 0.65) * grainDepthScale;
    color += noise * grainStrength;

    if (uQualityLevel >= -0.5) {
      float scan = sin(vUV.y * 720.0 + uTime * 12.0) * 0.003 * (0.3 + uGrain * 0.7) * grainDepthScale;
      color -= scan;
    }

    // 4b. Strong rectangular eye censor bar across enemy eyes (zero blur elsewhere)
    if (uBlurCount > 0.5) {
      float eyeMask = 0.0;
      vec2 eyeP1 = vec2(0.0);
      vec2 eyeDir = vec2(1.0, 0.0);
      float eyeLen = 0.0;
      float eyeHalfH = 0.01;
      float eyeStrength = 0.0;

      evalEyeCensorRect(baseUV, uBlurSeg0, uBlurMeta0, eyeMask, eyeP1, eyeDir, eyeLen, eyeHalfH, eyeStrength);
      evalEyeCensorRect(baseUV, uBlurSeg1, uBlurMeta1, eyeMask, eyeP1, eyeDir, eyeLen, eyeHalfH, eyeStrength);
      evalEyeCensorRect(baseUV, uBlurSeg2, uBlurMeta2, eyeMask, eyeP1, eyeDir, eyeLen, eyeHalfH, eyeStrength);
      evalEyeCensorRect(baseUV, uBlurSeg3, uBlurMeta3, eyeMask, eyeP1, eyeDir, eyeLen, eyeHalfH, eyeStrength);
      if (uBlurCount > 4.5) {
        evalEyeCensorRect(baseUV, uBlurSeg4, uBlurMeta4, eyeMask, eyeP1, eyeDir, eyeLen, eyeHalfH, eyeStrength);
        evalEyeCensorRect(baseUV, uBlurSeg5, uBlurMeta5, eyeMask, eyeP1, eyeDir, eyeLen, eyeHalfH, eyeStrength);
        evalEyeCensorRect(baseUV, uBlurSeg6, uBlurMeta6, eyeMask, eyeP1, eyeDir, eyeLen, eyeHalfH, eyeStrength);
        evalEyeCensorRect(baseUV, uBlurSeg7, uBlurMeta7, eyeMask, eyeP1, eyeDir, eyeLen, eyeHalfH, eyeStrength);
      }

      if (eyeMask > 0.004) {
        color = applyStrongEyeCensor(baseUV, eyeP1, eyeDir, eyeLen, eyeHalfH, eyeMask, eyeStrength, color);
      }
    }

    // 5. Optical lens housing vignette (rounded wide-angle bodycam housing edge + suppression tunnel vision)
    float vigRadius = length(aspectCentered * vec2(0.84, 1.0));
    float vignetteFactor = smoothstep(0.36, 1.10, vigRadius);
    float cornerHousing = smoothstep(0.76, 1.18, length(centered * vec2(1.42, 1.48)));
    float vigDarken = 1.0 - vignetteFactor * (0.34 + uVignette * 0.56 + uSuppression * 0.24) - cornerHousing * 0.28;
    color *= clamp(vigDarken, 0.05, 1.0);

    if (uDamage > 0.01) {
      float edgeMask = smoothstep(0.28, 1.02, vigRadius) * clamp(uDamage, 0.0, 1.0);
      color = mix(color, vec3(0.42, 0.02, 0.02), edgeMask * 0.62);
      float pulse = 0.5 + 0.5 * sin(uTime * 7.5);
      color *= 1.0 - edgeMask * 0.22 * pulse;
    }

    // 6. Optical Red Laser Reflection Glare (controlled CMOS lens scatter, starburst & subtle flare)
    if (uLaserGlareIntensity > 0.002) {
      float gInt = clamp(uLaserGlareIntensity, 0.0, 0.72);
      vec2 gDelta = (vUV - uLaserGlarePos) * vec2(uAspect, 1.0);
      float gDist = length(gDelta);
      float gAng = atan(gDelta.y, gDelta.x);

      // Crisp reflected laser core (650nm crimson -> controlled hot core)
      float hotCore = exp(-gDist * 68.0) * 0.78 + exp(-gDist * 22.0) * 0.42;
      // Tight corona + moderate localized lens scatter
      float corona = exp(-gDist * 7.5) * 0.56;
      float wideSpread = exp(-gDist * 2.35) * 0.34 + 0.11 / (1.0 + gDist * gDist * 4.2);

      // Coherent laser speckle shimmer + aperture/corneal diffraction spikes
      float rayFine =
        0.55 +
        0.45 * sin(gAng * 37.0 + uTime * 3.2) * cos(gAng * 23.0 - uTime * 2.5);
      float rayCoarse =
        pow(abs(cos(gAng * 3.0 + 0.35)), 16.0) * 0.62 +
        pow(abs(cos(gAng * 6.0 - 0.55)), 28.0) * 0.36 +
        pow(abs(sin(gAng * 11.0 + 0.9)), 20.0) * 0.20;
      float spikes = rayCoarse * exp(-gDist * 3.4) * (0.74 + 0.26 * rayFine);

      // Subtle CMOS sensor horizontal/vertical smear + microlens flare
      float horizSmear = exp(-abs(gDelta.y) * 62.0) * exp(-abs(gDelta.x) * 2.2) * 0.38;
      float vertSmear = exp(-abs(gDelta.x) * 86.0) * exp(-abs(gDelta.y) * 4.2) * 0.16;

      // Micro-scratched / dusty front lens element scatter around reflection
      float lensGrain = hash12(vUV * 420.0 + vec2(fract(uTime * 1.7) * 19.0));
      float speckleRing =
        smoothstep(0.015, 0.12, gDist) *
        exp(-gDist * 3.1) *
        (0.68 + 0.52 * lensGrain) *
        (0.65 + 0.35 * rayFine);

      // Internal lens glass ghost reflections opposite optical center (0.5, 0.5)
      vec2 gCenterOffset = uLaserGlarePos - vec2(0.5);
      vec2 ghost1Pos = vec2(0.5) - gCenterOffset * 0.55;
      vec2 ghost2Pos = vec2(0.5) - gCenterOffset * 1.15;
      float dGhost1 = length((vUV - ghost1Pos) * vec2(uAspect, 1.0));
      float dGhost2 = length((vUV - ghost2Pos) * vec2(uAspect, 1.0));
      float ghost1 =
        smoothstep(0.095, 0.015, dGhost1) * 0.14 +
        exp(-abs(dGhost1 - 0.075) * 72.0) * 0.09;
      float ghost2 = smoothstep(0.055, 0.008, dGhost2) * 0.10;

      float redEnergy =
        (corona * 0.72 +
          wideSpread * 0.58 +
          spikes * 0.76 +
          horizSmear +
          vertSmear +
          speckleRing * 0.28 +
          ghost1 +
          ghost2) *
        gInt;
      float coreEnergy = hotCore * gInt;

      // Gentle localized veiling glare without blinding the entire frame
      float veil = clamp((wideSpread * 0.24 + 0.06) * gInt, 0.0, 0.28);
      color = mix(color, color * vec3(1.06, 0.74, 0.72) + vec3(0.22, 0.012, 0.014), veil);

      vec3 laserCrimson = vec3(1.0, 0.032, 0.038);
      vec3 laserHotCore = vec3(1.0, 0.78, 0.82);
      if (uIrMode > 0.5) {
        laserCrimson = mix(laserCrimson, vec3(1.0, 0.38, 0.42), 0.35);
      }
      color += laserCrimson * redEnergy;
      color += mix(laserCrimson, laserHotCore, clamp(coreEnergy * 0.65, 0.0, 1.0)) * coreEnergy;

      // Subtle outer lens housing rim tint on direct specular glint
      float edgeScatter = smoothstep(0.35, 1.05, vigRadius) * clamp(gInt - 0.18, 0.0, 1.0);
      color += vec3(0.32, 0.010, 0.014) * edgeScatter * 0.24;
    }

    // 7. Fatal trauma optical defocus blur + consciousness desaturation
    if (uDeathBlur > 0.005) {
      float db = clamp(uDeathBlur, 0.0, 1.0);
      if (uQualityLevel < -0.5) {
        vec2 dRad = uTexelSize * (8.5 * db);
        vec3 dSum = color * 0.36;
        dSum += texture2D(textureSampler, clamp(baseUV + vec2(dRad.x, dRad.y), 0.002, 0.998)).rgb * 0.16;
        dSum += texture2D(textureSampler, clamp(baseUV + vec2(-dRad.x, dRad.y), 0.002, 0.998)).rgb * 0.16;
        dSum += texture2D(textureSampler, clamp(baseUV + vec2(dRad.x, -dRad.y), 0.002, 0.998)).rgb * 0.16;
        dSum += texture2D(textureSampler, clamp(baseUV + vec2(-dRad.x, -dRad.y), 0.002, 0.998)).rgb * 0.16;
        color = mix(color, dSum, min(1.0, db * 1.15));
      } else {
        vec2 dRad = uTexelSize * (16.5 * db);
        vec3 dSum = color;
        for (int i = 0; i < 10; i++) {
          float fi = float(i);
          float ang = fi * 2.3999632;
          float rad = sqrt((fi + 0.5) / 10.0);
          vec2 tapUV = clamp(baseUV + vec2(cos(ang), sin(ang)) * rad * dRad, 0.002, 0.998);
          dSum += texture2D(textureSampler, tapUV).rgb;
        }
        vec3 blurredColor = dSum / 11.0;
        color = mix(color, blurredColor, smoothstep(0.0, 0.45, db));
      }
      float dLuma = dot(color, vec3(0.299, 0.587, 0.114));
      color = mix(color, vec3(dLuma * 0.86), db * 0.56);
      color *= 1.0 - db * 0.36;
    }

    // 8. Heavy slow eyelid blinking until total pitch black
    if (uEyelidClose > 0.002) {
      float lidT = clamp(uEyelidClose, 0.0, 1.0);
      if (lidT >= 0.995) {
        color = vec3(0.0);
      } else {
        float curve = centered.x * centered.x * 0.28;
        float asymY = centered.y - 0.024 * lidT + (centered.y >= 0.0 ? -curve : curve) * 0.22;
        float eyeDist = abs(asymY);
        float slitHalf = mix(0.62, 0.0, pow(lidT, 0.92));
        float feather = 0.055 + 0.105 * clamp(uDeathBlur, 0.0, 1.0) + 0.03 * lidT;
        float openMask = 1.0 - smoothstep(max(0.0, slitHalf - feather), slitHalf + feather, eyeDist);
        float blackoutFade = 1.0 - smoothstep(0.76, 0.995, lidT);
        color *= openMask * blackoutFade;
      }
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
    suppressionAmount?: number,
    menuBlurAmount?: number,
    tabletBounds?: [number, number, number, number],
    laserGlare?: LaserGlareState,
    deathBlurAmount?: number,
    eyelidCloseAmount?: number
  ) => void;
  dispose: () => void;
}

const EMPTY_BLUR: FaceBlurBox = { u: 0, v: 0, u2: 0, v2: 0, radius: 0, radius2: 0, active: 0, strength: 0 };
const BLUR_SLOT_COUNT = 8;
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
  let currentMenuBlur = 0;
  let currentDeathBlur = 0;
  let currentEyelidClose = 0;
  let currentTabletBounds: [number, number, number, number] = [0.28, 0.20, 0.72, 0.80];
  let currentLaserGlareU = 0.5;
  let currentLaserGlareV = 0.5;
  let currentLaserGlareIntensity = 0;
  let activeConfig = initialConfig;
  let activeBlurs: FaceBlurBox[] = [];

  const isMobile = detectTouchDevice();
  const engine = scene.getEngine();
  const caps = engine.getCaps();
  const qualityToNum = (q: OpticsConfig['graphicsQuality']): number => {
    switch (q) {
      case 'performance':
        return -1;
      case 'low':
        return 0;
      case 'medium':
        return 1;
      case 'high':
        return 2;
      case 'ultra':
        return 3;
      case 'dlss5':
        return 4;
    }
  };

  const targetSamples = (q: OpticsConfig['graphicsQuality']): number => {
    const maxS = Math.max(1, caps.maxSamples || 1);
    if (q === 'performance' || q === 'low') return 1;
    if (q === 'medium') return Math.min(2, maxS);
    if (q === 'high') return Math.min(4, maxS);
    return Math.min(8, maxS);
  };

  const supportsFloatDepth = Boolean(caps.textureHalfFloatRender || caps.textureFloatRender);
  const depthRenderer = supportsFloatDepth
    ? scene.enableDepthRenderer(camera, false, false, Texture.NEAREST_SAMPLINGMODE, false)
    : null;
  const shouldUseDepth = (q: OpticsConfig['graphicsQuality']): boolean =>
    Boolean(depthRenderer) && q !== 'performance' && q !== 'low';
  let activeUseDepth = shouldUseDepth(initialConfig.graphicsQuality);
  if (depthRenderer) {
    depthRenderer.useOnlyInActiveCamera = true;
    depthRenderer.forceDepthWriteTransparentMeshes = false;
    depthRenderer.enabled = activeUseDepth;
    depthRenderer.getDepthMap().refreshRate = 1;
  }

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
      'uCamMaxZ',
      'uQualityLevel',
      'uUseDepth',
      'uTexelSize',
      'uMenuBlur',
      'uDeathBlur',
      'uEyelidClose',
      'uTabletBounds',
      'uLaserGlarePos',
      'uLaserGlareIntensity',
      ...BLUR_SEG_UNIFORMS,
      ...BLUR_META_UNIFORMS,
    ],
    depthRenderer ? ['uDepthSampler'] : null,
    1.0,
    camera,
    undefined,
    engine,
    false,
    depthRenderer ? '#define HAS_DEPTH 1' : null
  );

  let lastSamples = targetSamples(initialConfig.graphicsQuality);
  postProcess.samples = lastSamples;

  postProcess.onApply = (effect) => {
    const w = Math.max(1, engine.getRenderWidth());
    const h = Math.max(1, engine.getRenderHeight());
    const blurCount = Math.min(BLUR_SLOT_COUNT, activeBlurs.length);
    const uploadLimit = blurCount === 0 ? 0 : Math.min(BLUR_SLOT_COUNT, Math.ceil(blurCount / 4) * 4);

    if (depthRenderer) {
      effect.setTexture('uDepthSampler', depthRenderer.getDepthMap());
    }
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
    effect.setFloat('uCamMaxZ', Math.max(10, camera.maxZ || 320));
    effect.setFloat('uQualityLevel', qualityToNum(activeConfig.graphicsQuality));
    effect.setFloat('uUseDepth', activeUseDepth ? 1.0 : 0.0);
    effect.setFloat2('uTexelSize', 1.0 / w, 1.0 / h);
    effect.setFloat('uMenuBlur', currentMenuBlur);
    effect.setFloat('uDeathBlur', currentDeathBlur);
    effect.setFloat('uEyelidClose', currentEyelidClose);
    effect.setFloat4(
      'uTabletBounds',
      currentTabletBounds[0],
      currentTabletBounds[1],
      currentTabletBounds[2],
      currentTabletBounds[3]
    );
    effect.setFloat2('uLaserGlarePos', currentLaserGlareU, currentLaserGlareV);
    effect.setFloat('uLaserGlareIntensity', currentLaserGlareIntensity);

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
      suppressionAmount = 0,
      menuBlurAmount = 0,
      tabletBounds?: [number, number, number, number],
      laserGlare?: LaserGlareState,
      deathBlurAmount = 0,
      eyelidCloseAmount = 0
    ) {
      currentTime = timeSec;
      currentImpact = impactAmount;
      currentDamage = damageAmount;
      currentSuppression = suppressionAmount;
      currentMenuBlur = Math.max(0, Math.min(1, menuBlurAmount));
      currentDeathBlur = Math.max(0, Math.min(1, deathBlurAmount));
      currentEyelidClose = Math.max(0, Math.min(1, eyelidCloseAmount));
      if (tabletBounds) {
        currentTabletBounds = tabletBounds;
      }
      if (laserGlare) {
        currentLaserGlareU = laserGlare.u;
        currentLaserGlareV = laserGlare.v;
        currentLaserGlareIntensity = Math.max(0, laserGlare.intensity);
      } else {
        currentLaserGlareIntensity = 0;
      }
      activeConfig = config;
      const nextUseDepth = shouldUseDepth(config.graphicsQuality);
      if (nextUseDepth !== activeUseDepth) {
        activeUseDepth = nextUseDepth;
        if (depthRenderer) {
          depthRenderer.enabled = activeUseDepth;
        }
      }
      const desiredSamples = targetSamples(config.graphicsQuality);
      if (desiredSamples !== lastSamples) {
        lastSamples = desiredSamples;
        postProcess.samples = desiredSamples;
      }
      if (faceBlurs) {
        activeBlurs = faceBlurs;
      }
    },
    dispose() {
      if (depthRenderer) {
        scene.disableDepthRenderer(camera);
      }
      postProcess.dispose(camera);
    },
  };
}

