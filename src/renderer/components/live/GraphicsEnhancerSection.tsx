import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Download,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Palette,
  Power,
  RotateCcw,
  Sliders,
  Sparkles,
  Upload,
} from 'lucide-react';
import type {
  AppLanguage,
  GraphicsEnhancerConfig,
  GraphicsEnhancerStatus,
  GraphicsInstallProgress,
  GraphicsPresetItem,
  UpscalerBackend,
} from '../../../shared/types';
import type { TranslationKeys } from '../../../shared/i18n';
import { useApp } from '../../state/AppContext';

const CUSTOM_PREVIEW_STORAGE_KEY = 'silverium.graphicsPreviewImage';

const GALLERY_CATEGORIES: Array<{ id: string; labelKey: TranslationKeys }> = [
  { id: 'All', labelKey: 'galAll' },
  { id: 'Scenery', labelKey: 'galScenery' },
  { id: 'Portrait', labelKey: 'galPortrait' },
  { id: 'Realistic', labelKey: 'galRealistic' },
  { id: 'Lighting', labelKey: 'galLighting' },
  { id: 'Anime', labelKey: 'galAnime' },
  { id: 'Sharp', labelKey: 'galSharp' },
  { id: 'Soft', labelKey: 'galSoft' },
  { id: 'Cinematic', labelKey: 'galCinematic' },
  { id: 'Custom', labelKey: 'galCustom' },
];

const PRESET_I18N: Record<
  string,
  Partial<Record<AppLanguage, { name: string; desc: string; bestFor: string }>>
> = {
  'warm-rose': {
    zh: {
      name: '暖粉玫瑰 (Warm Rose)',
      desc: '柔和玫瑰色调搭配柔光泛光与细腻锐化，让角色肤色呈现通透红润光泽，街景更具温暖氛围。',
      bestFor: '全场景通用',
    },
    ja: {
      name: 'ウォームローズ',
      desc: '温かみのあるローズ色調とソフトブルーム・繊細なシャープ化で肌と街並みを華やかに演出します。',
      bestFor: 'オールラウンド',
    },
    ko: {
      name: '웜 로즈 (Warm Rose)',
      desc: '따뜻한 로즈 색감 보정과 은은한 블룸, 섬세한 샤프닝으로 피부 톤과 거리를 화사하게 연출합니다.',
      bestFor: '올라운드',
    },
  },
  'victorian-gold': {
    zh: {
      name: '维多利亚鎏金',
      desc: '白银之城标志性暖金高光与深邃建筑暗部对比，大幅提升石板路与服饰材质细节。',
      bestFor: '城市探索',
    },
    ja: {
      name: 'ヴィクトリアン・ゴールド',
      desc: '真鍮色のハイライトと重厚な陰影コントラストで、石畳や衣装の質感を際立たせます。',
      bestFor: '街探索',
    },
    ko: {
      name: '빅토리안 골드',
      desc: '황동빛 하이라이트와 깊이 있는 그림자 대비로 건축물과 의상 디테일을 선명하게 살려줍니다.',
      bestFor: '도시 탐험',
    },
  },
  'neural-sunset': {
    zh: {
      name: '神经落日重打光',
      desc: '浓郁黄金时刻 HDR 氛围光效与高光泛光，呈现次世代光影质感。',
      bestFor: '黄昏与摄影',
    },
    ja: {
      name: 'ニューラル・サンセット',
      desc: '黄金色のHDRリライティングと大気ブルームでドラマチックな夕景を描き出します。',
      bestFor: '夕景・撮影',
    },
    ko: {
      name: '뉴럴 선셋 리라이트',
      desc: '풍부한 골든아워 HDR 조명과 대기 블룸 효과로 차세대 광원 분위기를 연출합니다.',
      bestFor: '노을 & 스크린샷',
    },
  },
  'crisp-sharpen': {
    zh: {
      name: '原色超清锐化',
      desc: '零偏色抗锯齿与自适应锐化，彻底消除虚幻 5 超分模糊，保持原版色彩。',
      bestFor: '高帧率战斗',
    },
    ja: {
      name: 'クリスタル・シャープ',
      desc: '色味を変えずにUE5特有のぼやけを除去する軽量シャープ＆アンチエイリアス設定。',
      bestFor: '戦闘・高FPS',
    },
    ko: {
      name: '크리스탈 네이티브 선명화',
      desc: '원본 색감을 유지하면서 UE5 업스케일링 흐림만 깔끔하게 제거하는 초경량 프리셋.',
      bestFor: '전투 & 고프레임',
    },
  },
  'bright-anime': {
    zh: {
      name: '鲜亮二次元',
      desc: '提亮中间调与服装色彩饱和度，强化角色轮廓线条表现。',
      bestFor: '角色展示',
    },
    ja: {
      name: 'セルシェード・ポップ',
      desc: '明るい中間調と鮮やかな彩度でキャラクター衣装と輪郭をくっきり見せます。',
      bestFor: 'キャラ鑑賞',
    },
    ko: {
      name: '셀 셰이드 팝',
      desc: '화사한 중간 톤과 선명한 채도로 캐릭터 의상과 외곽선을 또렷하게 강조합니다.',
      bestFor: '캐릭터 감상',
    },
  },
  'silvernia-noir': {
    zh: {
      name: '银城侦探黑色电影',
      desc: '冷冽月光银色调与哥特暗部层次，专为夜间推理与剧情探索打造。',
      bestFor: '夜景与剧情',
    },
    ja: {
      name: '探偵ノワール',
      desc: '冷ややかな月光シルバーと重厚なシャドウで夜のシルバニアを引き立てます。',
      bestFor: '夜景・ストーリー',
    },
    ko: {
      name: '디텍티브 느와르',
      desc: '차가운 달빛 실버 톤과 묵직한 그림자로 밤거리와 추리 스토리에 몰입감을 더합니다.',
      bestFor: '야경 & 스토리',
    },
  },
  'porcelain-portrait': {
    zh: {
      name: '凝脂人像摄影棚',
      desc: '柔化面部高光过渡并精准锐化眼眸与发丝，适合近景角色特写。',
      bestFor: '近景人像',
    },
    ja: {
      name: 'ポーセリン・スタジオ',
      desc: '柔らかなハイライト拡散と瞳・髪の繊細なシャープ化で近接撮影に最適です。',
      bestFor: 'ポートレート',
    },
    ko: {
      name: '포슬린 스튜디오',
      desc: '부드러운 하이라이트 확산과 눈매·머리카락 디테일 보정으로 클로즈업 촬영에 최적화되었습니다.',
      bestFor: '클로즈업 인물',
    },
  },
  'emerald-gaslight': {
    zh: {
      name: '炼金煤气灯影调',
      desc: '翡翠冷青暗部与暖钨丝街灯冷暖撞色，浓郁蒸汽朋克胶片感。',
      bestFor: '过场演出',
    },
    ja: {
      name: 'アルケミカル・ガスライト',
      desc: 'エメラルドの影と暖かい街灯の対比が美しいスチームパンク映画風カラー。',
      bestFor: 'カットシーン',
    },
    ko: {
      name: '알케미컬 가스라이트',
      desc: '에메랄드빛 그림자와 따뜻한 가로등 불빛이 어우러진 스팀펑크 시네마틱 색감.',
      bestFor: '컷신 연출',
    },
  },
};

const UPSCALER_I18N: Record<
  UpscalerBackend,
  Record<AppLanguage, { title: string; badge: string; desc: string }>
> = {
  auto: {
    en: {
      title: 'Smart Auto',
      badge: 'Recommended',
      desc: 'Automatically picks the sharpest upscaler supported by your graphics card.',
    },
    zh: {
      title: '智能自动匹配',
      badge: '推荐',
      desc: '根据当前显卡自动选择画质最清晰、帧率最稳的超分辨率方案。',
    },
    ja: {
      title: 'スマート自動選択',
      badge: '推奨',
      desc: 'お使いのGPUに最適な高画質アップスケーラーを自動選択します。',
    },
    ko: {
      title: '스마트 자동 선택',
      badge: '권장',
      desc: '그래픽카드에 가장 적합하고 선명한 업스케일러를 자동으로 선택합니다.',
    },
    ru: {
      title: 'Автовыбор',
      badge: 'Рекомендуется',
      desc: 'Автоматически подбирает самый чёткий апскейлер для вашей видеокарты.',
    },
  },
  dlss: {
    en: {
      title: 'NVIDIA DLSS & Neural',
      badge: 'RTX / DLSS 5 Ready',
      desc: 'Direct hardware passthrough for RTX DLSS, DLAA, and latest driver neural overrides.',
    },
    zh: {
      title: 'NVIDIA DLSS 与神经渲染',
      badge: 'RTX / DLSS 5 就绪',
      desc: '原生直通 RTX 硬件 DLSS、DLAA 及最新驱动级神经网络增强。',
    },
    ja: {
      title: 'NVIDIA DLSS & Neural',
      badge: 'RTX / DLSS 5 対応',
      desc: 'RTXハードウェアのDLSS・DLAAおよび最新ドライバー機能を直接適用します。',
    },
    ko: {
      title: 'NVIDIA DLSS & 뉴럴',
      badge: 'RTX / DLSS 5 지원',
      desc: 'RTX 하드웨어 DLSS, DLAA 및 최신 드라이버 뉴럴 렌더링을 직접 연결합니다.',
    },
    ru: {
      title: 'NVIDIA DLSS и Neural',
      badge: 'RTX / DLSS 5 Ready',
      desc: 'Аппаратный проброс RTX DLSS, DLAA и нейросетевого сглаживания драйвера.',
    },
  },
  fsr31: {
    en: {
      title: 'AMD FSR 4.1 / 3.1',
      badge: 'High FPS',
      desc: 'Crisp temporal upscaling and frame boost across AMD, NVIDIA GTX/RTX, and handhelds.',
    },
    zh: {
      title: 'AMD FSR 4.1 / 3.1',
      badge: '高帧率',
      desc: '适用于 AMD、NVIDIA 全系显卡与掌机的高帧率时域超分辨率方案。',
    },
    ja: {
      title: 'AMD FSR 4.1 / 3.1',
      badge: '高FPS',
      desc: 'AMD・NVIDIA・携帯ゲーミングPCで幅広く動作する高速アップスケーリング。',
    },
    ko: {
      title: 'AMD FSR 4.1 / 3.1',
      badge: '고프레임',
      desc: 'AMD, NVIDIA 및 UMPC 전반에서 높은 프레임과 선명도를 제공합니다.',
    },
    ru: {
      title: 'AMD FSR 4.1 / 3.1',
      badge: 'Высокий FPS',
      desc: 'Чёткий темпоральный апскейлинг для AMD, NVIDIA GTX/RTX и портативных ПК.',
    },
  },
  xess: {
    en: {
      title: 'Intel XeSS 3.0',
      badge: 'Ultra Clean AA',
      desc: 'Eliminates shimmering edges and blurry foliage on any modern GPU.',
    },
    zh: {
      title: 'Intel XeSS 3.0',
      badge: '纯净抗锯齿',
      desc: '有效消除边缘闪烁与远景树叶噪点，兼容所有主流显卡。',
    },
    ja: {
      title: 'Intel XeSS 3.0',
      badge: '高精度AA',
      desc: '輪郭のチラつきや遠景のぼやけを抑える高品質アンチエイリアス。',
    },
    ko: {
      title: 'Intel XeSS 3.0',
      badge: '고품질 AA',
      desc: '모든 최신 그래픽카드에서 계단 현상과 식생 흐림을 깔끔하게 억제합니다.',
    },
    ru: {
      title: 'Intel XeSS 3.0',
      badge: 'Чистое сглаживание',
      desc: 'Убирает мерцание краёв и мыло на растительности на любой современной видеокарте.',
    },
  },
};

function PerfBars({ cost = 1 }: { cost?: 1 | 2 | 3 }) {
  return (
    <span className="inline-flex items-end gap-[2px] h-3">
      {[1, 2, 3].map((bar) => {
        const active = bar <= cost;
        const heightClass = bar === 1 ? 'h-1.5' : bar === 2 ? 'h-2.5' : 'h-3';
        return (
          <span
            key={bar}
            className={`w-[3px] rounded-[1px] ${heightClass} ${
              active ? 'bg-[#D4AF6A]' : 'bg-[rgba(215,224,242,0.18)]'
            }`}
          />
        );
      })}
    </span>
  );
}

function PreviewCanvas({
  customImage,
  portraitUrl,
  filterCss,
  upscaleCrisp,
}: {
  customImage: string | null;
  portraitUrl?: string;
  filterCss?: string;
  upscaleCrisp: boolean;
}) {
  const [portraitBroken, setPortraitBroken] = useState(false);

  const combinedFilter = useMemo(() => {
    const parts: string[] = [];
    if (!upscaleCrisp) {
      parts.push('blur(0.65px) contrast(0.95)');
    } else {
      parts.push('contrast(1.04)');
    }
    if (filterCss) {
      parts.push(filterCss);
    }
    return parts.join(' ');
  }, [filterCss, upscaleCrisp]);

  if (customImage) {
    return (
      <img
        src={customImage}
        alt="Preset comparison"
        draggable={false}
        style={{ filter: combinedFilter }}
        className="h-full w-full object-cover select-none"
      />
    );
  }

  return (
    <div
      className="relative h-full w-full overflow-hidden select-none bg-[#10131d]"
      style={{ filter: combinedFilter }}
    >
      <svg
        viewBox="0 0 800 450"
        preserveAspectRatio="xMidYMid slice"
        className="h-full w-full block"
      >
        <defs>
          <linearGradient id="svSky" x1="0" y1="0" x2="0.3" y2="1">
            <stop offset="0%" stopColor="#263354" />
            <stop offset="48%" stopColor="#4f4362" />
            <stop offset="100%" stopColor="#9d7365" />
          </linearGradient>
          <radialGradient id="svSun" cx="68%" cy="30%" r="45%">
            <stop offset="0%" stopColor="#fff3d6" stopOpacity="0.92" />
            <stop offset="35%" stopColor="#e8b478" stopOpacity="0.42" />
            <stop offset="100%" stopColor="#263354" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="svArch" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#12141c" />
            <stop offset="100%" stopColor="#1d202b" />
          </linearGradient>
        </defs>

        <rect width="800" height="450" fill="url(#svSky)" />
        <rect width="800" height="450" fill="url(#svSun)" />

        <polygon points="110,360 110,195 142,115 174,195 174,360" fill="#2b2d42" opacity="0.75" />
        <polygon points="195,360 195,165 235,88 275,165 275,360" fill="#32334a" opacity="0.8" />
        <polygon points="540,360 540,175 582,96 624,175 624,360" fill="#2f3046" opacity="0.78" />
        <rect x="285" y="215" width="235" height="145" fill="#38374d" opacity="0.65" />

        <polygon points="540,0 690,0 440,450 260,450" fill="#ffe7ba" opacity="0.09" />

        <rect x="60" y="348" width="680" height="14" fill="#252836" />
        <rect x="60" y="418" width="680" height="32" fill="#141720" />
        {[120, 180, 240, 300, 500, 560, 620, 680].map((x) => (
          <rect key={x} x={x} y="362" width="12" height="56" rx="4" fill="#1e212d" />
        ))}

        <rect x="0" y="0" width="84" height="450" fill="url(#svArch)" />
        <rect x="716" y="0" width="84" height="450" fill="url(#svArch)" />
        <path d="M84,0 L716,0 L716,42 Q400,4 84,42 Z" fill="#14161f" />
        <line x1="84" y1="0" x2="84" y2="450" stroke="#D4AF6A" strokeOpacity="0.32" strokeWidth="2" />
        <line x1="716" y1="0" x2="716" y2="450" stroke="#D4AF6A" strokeOpacity="0.32" strokeWidth="2" />
      </svg>

      {portraitUrl && !portraitBroken && (
        <img
          src={portraitUrl}
          alt=""
          draggable={false}
          onError={() => setPortraitBroken(true)}
          className="pointer-events-none absolute bottom-0 left-1/2 -translate-x-1/2 h-[94%] object-contain drop-shadow-[0_14px_28px_rgba(0,0,0,0.75)]"
        />
      )}
    </div>
  );
}

export interface GraphicsEnhancerSectionProps {
  mode?: 'filters' | 'upscaler';
}

export function GraphicsEnhancerSection({ mode = 'filters' }: GraphicsEnhancerSectionProps) {
  const { lang, t, config, characters, mods, notify } = useApp();
  const [status, setStatus] = useState<GraphicsEnhancerStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<GraphicsInstallProgress | null>(null);

  const [splitPct, setSplitPct] = useState(46);
  const [draggingSplit, setDraggingSplit] = useState(false);
  const [leftBase, setLeftBase] = useState<'original' | 'upscale' | 'filter'>('original');
  const [previewFilterOn, setPreviewFilterOn] = useState(true);
  const [previewUpscaleOn, setPreviewUpscaleOn] = useState(true);
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [inspectedPresetFile, setInspectedPresetFile] = useState<string>('');
  const [sharpnessDraft, setSharpnessDraft] = useState(0.45);

  const [customImage, setCustomImage] = useState<string | null>(() => {
    try {
      return localStorage.getItem(CUSTOM_PREVIEW_STORAGE_KEY);
    } catch {
      return null;
    }
  });

  const stageRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const activeModdingMode = config?.moddingMode || 'hybrid';

  const getLocalizedPresetText = useCallback(
    (preset: GraphicsPresetItem) => {
      if (lang === 'en') {
        return {
          name: preset.name,
          desc: preset.description,
          bestFor: preset.bestFor || 'All-round',
        };
      }
      const tr = PRESET_I18N[preset.id]?.[lang];
      return {
        name: tr?.name || preset.name,
        desc: tr?.desc || preset.description,
        bestFor: tr?.bestFor || preset.bestFor || 'All-round',
      };
    },
    [lang]
  );

  useEffect(() => {
    window.silverium
      ?.getGraphicsStatus()
      .then((st) => {
        setStatus(st);
        if (st?.settings?.activePresetFile) {
          setInspectedPresetFile((prev) => prev || st.settings.activePresetFile);
        }
        if (typeof st?.settings?.sharpnessValue === 'number') {
          setSharpnessDraft(st.settings.sharpnessValue);
        }
      })
      .catch(() => {});

    const unsub = window.silverium?.onGraphicsProgress?.((evt) => {
      setProgress(evt);
    });
    return () => unsub?.();
  }, [config?.moddingMode]);

  const loadPreviewBlob = useCallback(
    (file: File) => {
      if (!file.type.startsWith('image/')) return;
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === 'string' ? reader.result : null;
        if (result) {
          setCustomImage(result);
          try {
            localStorage.setItem(CUSTOM_PREVIEW_STORAGE_KEY, result);
          } catch {
            // ignore quota errors
          }
          notify(t('changeImage'), 'success');
        }
      };
      reader.readAsDataURL(file);
    },
    [notify, t]
  );

  useEffect(() => {
    if (mode !== 'filters') return;
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            loadPreviewBlob(blob);
            break;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [mode, loadPreviewBlob]);

  const updateSplitFromClientX = useCallback((clientX: number) => {
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSplitPct(Math.max(5, Math.min(95, pct)));
  }, []);

  useEffect(() => {
    if (!draggingSplit) return;
    const onMove = (e: MouseEvent) => updateSplitFromClientX(e.clientX);
    const onUp = () => setDraggingSplit(false);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [draggingSplit, updateSplitFromClientX]);

  const settings = status?.settings;
  const presets = status?.presets || [];

  const inspectedPreset: GraphicsPresetItem = useMemo(() => {
    return (
      presets.find((p) => p.fileName === inspectedPresetFile) ||
      presets.find((p) => p.fileName === settings?.activePresetFile) ||
      presets[0] || {
        id: 'warm-rose',
        name: 'Warm Rose',
        description: 'Warm rose grading with soft bloom and gentle sharpening.',
        fileName: 'Warm_Rose_Glow.ini',
        builtIn: true,
        previewFilterCss: 'contrast(1.10) saturate(1.22) sepia(0.14)',
        tags: ['Portrait', 'Scenery', 'Soft'],
        effects: ['Sharpening', 'Color grading', 'Bloom'],
        perfCost: 2,
        bestFor: 'All-round',
      }
    );
  }, [presets, inspectedPresetFile, settings?.activePresetFile]);

  const inspectedText = getLocalizedPresetText(inspectedPreset);

  const filteredPresets = useMemo(() => {
    if (selectedCategory === 'All') return presets;
    if (selectedCategory === 'Custom') return presets.filter((p) => !p.builtIn);
    return presets.filter((p) =>
      (p.tags || []).some((tag) => tag.toLowerCase() === selectedCategory.toLowerCase())
    );
  }, [presets, selectedCategory]);

  const fallbackPortraitUrl = useMemo(() => {
    const modThumb = mods.find((m) => m.enabled && m.thumbnailUrl)?.thumbnailUrl;
    if (modThumb) return modThumb;
    return characters.find((c) => c.avatarUrl)?.avatarUrl;
  }, [mods, characters]);

  const updateSetting = async (patch: Partial<GraphicsEnhancerConfig>, toastMsg?: string) => {
    setBusy(true);
    try {
      const res = await window.silverium.applyGraphicsSettings(patch);
      setStatus(res.status);
      if (!res.ok) {
        notify(res.error || 'Error', 'error');
      } else if (toastMsg) {
        notify(toastMsg, 'success');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error', 'error');
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const handleInstall = async (target: 'optiscaler' | 'reshade' | 'both') => {
    setBusy(true);
    try {
      const res = await window.silverium.installOrUpdateGraphics(target);
      setStatus(res.status);
      if (res.ok) {
        notify(`${t('ready')} (${res.status.shaderCount || 60}+ .FX)`, 'success');
      } else {
        notify(res.error || 'Download failed.', 'error');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Download failed.', 'error');
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const handleApplyInspectedPreset = async () => {
    await updateSetting(
      {
        reshadeEnabled: true,
        activePresetFile: inspectedPreset.fileName,
      },
      `${inspectedText.name} (Home / ${settings?.effectToggleKey || 'F6'})`
    );
  };

  const handleImportIni = async () => {
    setBusy(true);
    try {
      const res = await window.silverium.importReshadePreset();
      setStatus(res.status);
      if (res.ok && res.importedFile) {
        setInspectedPresetFile(res.importedFile);
        notify(`${res.importedFile}`, 'success');
      } else if (res.error) {
        notify(res.error, 'error');
      }
    } finally {
      setBusy(false);
    }
  };

  const resetCustomImage = () => {
    setCustomImage(null);
    try {
      localStorage.removeItem(CUSTOM_PREVIEW_STORAGE_KEY);
    } catch {
      // ignore
    }
  };

  const isCurrentPresetApplied =
    Boolean(settings?.reshadeEnabled) && settings?.activePresetFile === inspectedPreset.fileName;

  const rightLabel =
    [previewFilterOn ? inspectedText.name : null, previewUpscaleOn ? 'DLSS' : null]
      .filter(Boolean)
      .join(' + ') || t('original');

  const leftLabel =
    leftBase === 'upscale'
      ? t('upscaleCrisp')
      : leftBase === 'filter'
        ? inspectedText.name
        : t('original');

  // ============================================================================
  // MODE B: UPSCALER & SHARPNESS STUDIO
  // ============================================================================
  if (mode === 'upscaler') {
    return (
      <div className="space-y-5">
        {progress && (
          <div className="rounded-[12px] border border-[#D4AF6A]/35 bg-[#161820] p-3.5 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#ECEFF6] font-medium">{progress.stage}</span>
              <span className="font-mono text-[#D4AF6A]">{progress.percent}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#0D0E12]">
              <div
                className="h-full bg-gradient-to-r from-[#D4AF6A] to-[#f3d999] transition-all duration-200"
                style={{ width: `${progress.percent}%` }}
              />
            </div>
          </div>
        )}

        <div className="rounded-[14px] border border-[rgba(215,224,242,0.07)] bg-[#161820] p-5 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-[#D4AF6A]/40 bg-[#D4AF6A]/12 text-[#D4AF6A]">
                <Sparkles className="h-5 w-5" />
              </div>
              <div>
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h2 className="font-display text-base font-semibold text-[#ECEFF6]">
                    {t('upscalerTitle')}
                  </h2>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold border ${
                      settings?.optiscalerEnabled
                        ? 'border-[#5CC48A]/40 bg-[#5CC48A]/12 text-[#5CC48A]'
                        : 'border-[rgba(215,224,242,0.1)] bg-[#1D202A] text-[#9BA3B5]'
                    }`}
                  >
                    {settings?.optiscalerEnabled
                      ? `${t('statusActive')}${status?.optiscalerVersion ? ` • ${status.optiscalerVersion}` : ''}`
                      : t('statusDisabled')}
                  </span>
                </div>
                <p className="mt-1 text-xs text-[#9BA3B5]">{t('upscalerDesc')}</p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                disabled={busy}
                onClick={() => handleInstall('optiscaler')}
                className="btn-obsidian inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium"
              >
                {busy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#D4AF6A]" />
                ) : (
                  <Download className="h-3.5 w-3.5 text-[#D4AF6A]" />
                )}
                <span>
                  {status?.optiscalerDownloaded ? t('updateUpscaler') : t('downloadUpscaler')}
                </span>
              </button>

              <button
                type="button"
                disabled={busy}
                role="switch"
                aria-checked={Boolean(settings?.optiscalerEnabled)}
                onClick={() =>
                  updateSetting(
                    { optiscalerEnabled: !settings?.optiscalerEnabled },
                    !settings?.optiscalerEnabled ? 'OptiScaler ON (Insert)' : 'OptiScaler OFF'
                  )
                }
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                  settings?.optiscalerEnabled ? 'bg-[#D4AF6A]' : 'bg-[#262A36]'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-[#0D0E12] transition-transform ${
                    settings?.optiscalerEnabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
            {(['auto', 'dlss', 'fsr31', 'xess'] as UpscalerBackend[]).map((backendId) => {
              const selected = (settings?.upscalerBackend || 'auto') === backendId;
              const copy = UPSCALER_I18N[backendId][lang] || UPSCALER_I18N[backendId].en;
              return (
                <button
                  key={backendId}
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    updateSetting(
                      { upscalerBackend: backendId, optiscalerEnabled: true },
                      copy.title
                    )
                  }
                  className={`flex flex-col justify-between rounded-[12px] border p-4 text-left transition ${
                    selected
                      ? 'border-[#D4AF6A]/55 bg-[#D4AF6A]/12 text-[#ECEFF6]'
                      : 'border-[rgba(215,224,242,0.07)] bg-[#111318] text-[#9BA3B5] hover:border-[rgba(215,224,242,0.18)] hover:text-[#ECEFF6]'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded bg-[#1D202A] px-2 py-0.5 text-[10px] font-semibold text-[#D4AF6A]">
                        {copy.badge}
                      </span>
                      {selected && <Check className="h-4 w-4 text-[#D4AF6A]" />}
                    </div>
                    <div className="mt-2.5 text-sm font-semibold text-[#ECEFF6]">{copy.title}</div>
                    <p className="mt-1 text-xs leading-relaxed text-[#9BA3B5]">{copy.desc}</p>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2 border-t border-[rgba(215,224,242,0.07)]">
            <div className="rounded-[10px] border border-[rgba(215,224,242,0.07)] bg-[#111318] p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <label className="inline-flex items-center gap-2 cursor-pointer font-medium text-[#ECEFF6]">
                  <input
                    type="checkbox"
                    checked={Boolean(settings?.sharpnessOverride ?? true)}
                    disabled={busy}
                    onChange={(e) => updateSetting({ sharpnessOverride: e.target.checked })}
                    className="accent-[#D4AF6A]"
                  />
                  <span>{t('extraSharpness')}</span>
                </label>
                <span className="font-mono text-[#D4AF6A]">
                  {Math.round(sharpnessDraft * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={sharpnessDraft}
                disabled={busy || !(settings?.sharpnessOverride ?? true)}
                onChange={(e) => setSharpnessDraft(Number.parseFloat(e.target.value))}
                onMouseUp={() => updateSetting({ sharpnessValue: sharpnessDraft })}
                onTouchEnd={() => updateSetting({ sharpnessValue: sharpnessDraft })}
                className="w-full accent-[#D4AF6A] cursor-pointer disabled:opacity-40"
              />
            </div>

            <div className="rounded-[10px] border border-[rgba(215,224,242,0.07)] bg-[#111318] p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2">
                <span className="text-[#9BA3B5]">{t('releaseLabel')}</span>
                {(['nightly', 'stable'] as const).map((ch) => (
                  <button
                    key={ch}
                    type="button"
                    disabled={busy}
                    onClick={() => updateSetting({ optiscalerChannel: ch })}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium border transition ${
                      (settings?.optiscalerChannel || 'nightly') === ch
                        ? 'border-[#D4AF6A]/50 bg-[#D4AF6A]/15 text-[#f3d999]'
                        : 'border-[rgba(215,224,242,0.08)] bg-[#161820] text-[#9BA3B5]'
                    }`}
                  >
                    {ch === 'nightly' ? t('nightlyRec') : t('stableLabel')}
                  </button>
                ))}
              </div>

              <label className="inline-flex items-center gap-2 cursor-pointer text-xs text-[#ECEFF6]">
                <input
                  type="checkbox"
                  checked={Boolean(settings?.fpsOverlayEnabled)}
                  disabled={busy}
                  onChange={(e) => updateSetting({ fpsOverlayEnabled: e.target.checked })}
                  className="accent-[#D4AF6A]"
                />
                <span>{t('showFpsCounter')}</span>
              </label>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ============================================================================
  // MODE A: PRESET GALLERY & SPLIT-SLIDER STUDIO
  // ============================================================================
  return (
    <div className="space-y-5">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) loadPreviewBlob(f);
          e.target.value = '';
        }}
      />

      {activeModdingMode === 'safe' && (
        <div className="rounded-[10px] border border-[#D4AF6A]/35 bg-[#D4AF6A]/10 px-4 py-2.5 text-xs text-[#f3d999]">
          <strong>{t('modeVanilla')}</strong> — {t('switchToModded')}
        </div>
      )}

      {progress && (
        <div className="rounded-[12px] border border-[#D4AF6A]/35 bg-[#161820] p-3.5 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="text-[#ECEFF6] font-medium">{progress.stage}</span>
            <span className="font-mono text-[#D4AF6A]">{progress.percent}%</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#0D0E12]">
            <div
              className="h-full bg-gradient-to-r from-[#D4AF6A] to-[#f3d999] transition-all duration-200"
              style={{ width: `${progress.percent}%` }}
            />
          </div>
        </div>
      )}

      {/* Gallery Top Header Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[rgba(215,224,242,0.07)] pb-3">
        <div className="flex items-center gap-2.5">
          <Palette className="h-4 w-4 text-[#D4AF6A]" />
          <h2 className="text-sm font-semibold tracking-wide text-[#ECEFF6]">
            {t('presetGallery')}
          </h2>
          <span className="rounded-full border border-[rgba(215,224,242,0.1)] bg-[#161820] px-2.5 py-0.5 text-[10px] text-[#9BA3B5]">
            {status?.reshadeDownloaded
              ? `${status.shaderCount || 60}${t('fxInstalledSuffix')}`
              : t('fxAutoInstall')}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#9BA3B5]">
          <div className="hidden sm:flex items-center gap-2.5">
            <span>{t('costLabel')}</span>
            <span className="inline-flex items-center gap-1">
              <PerfBars cost={1} /> L
            </span>
            <span className="inline-flex items-center gap-1">
              <PerfBars cost={2} /> M
            </span>
            <span className="inline-flex items-center gap-1">
              <PerfBars cost={3} /> H
            </span>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={() => handleInstall('both')}
            className="btn-obsidian inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-medium"
          >
            {busy ? (
              <Loader2 className="h-3 w-3 animate-spin text-[#D4AF6A]" />
            ) : (
              <Download className="h-3 w-3 text-[#D4AF6A]" />
            )}
            <span>
              {status?.reshadeDownloaded ? t('reinstallFx') : t('installFiltersUpscaler')}
            </span>
          </button>
        </div>
      </div>

      {/* Left Base vs Right Stack Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2">
          <span className="text-[#5E6576]">{t('leftBase')}</span>
          <div className="inline-flex items-center rounded-lg border border-[rgba(215,224,242,0.08)] bg-[#14161E] p-0.5">
            {(
              [
                ['original', t('original')],
                ['upscale', t('upscaleCrisp')],
                ['filter', t('filterLayer')],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setLeftBase(id)}
                className={`rounded-md px-3 py-1 text-[11px] font-medium transition ${
                  leftBase === id
                    ? 'bg-[#222634] text-[#ECEFF6] shadow-sm'
                    : 'text-[#9BA3B5] hover:text-[#ECEFF6]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[#5E6576]">{t('rightStack')}</span>
          <button
            type="button"
            onClick={() => setPreviewFilterOn((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold transition ${
              previewFilterOn
                ? 'border-[#f497a9]/50 bg-[#f497a9]/15 text-[#fbcfe8]'
                : 'border-[rgba(215,224,242,0.1)] bg-[#161820] text-[#9BA3B5]'
            }`}
          >
            <Palette className="h-3 w-3" />
            <span>{t('filterLayer')}</span>
            {previewFilterOn && <Check className="h-3 w-3" />}
          </button>

          <button
            type="button"
            onClick={() => setPreviewUpscaleOn((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold transition ${
              previewUpscaleOn
                ? 'border-[#5CC48A]/50 bg-[#5CC48A]/14 text-[#9ef0c0]'
                : 'border-[rgba(215,224,242,0.1)] bg-[#161820] text-[#9BA3B5]'
            }`}
          >
            <Sparkles className="h-3 w-3" />
            <span>{t('upscaleLayer')}</span>
            {previewUpscaleOn && <Check className="h-3 w-3" />}
          </button>
        </div>
      </div>

      {/* Hero Split Comparison + Right Preset Details */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        <div className="xl:col-span-7 flex flex-col">
          <div
            ref={stageRef}
            onMouseDown={(e) => {
              setDraggingSplit(true);
              updateSplitFromClientX(e.clientX);
            }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const f = e.dataTransfer.files?.[0];
              if (f) loadPreviewBlob(f);
            }}
            className="relative aspect-[16/10] w-full cursor-ew-resize overflow-hidden rounded-[14px] border border-[rgba(215,224,242,0.1)] bg-[#0D0E12] shadow-2xl"
          >
            <div className="absolute inset-0">
              <PreviewCanvas
                customImage={customImage}
                portraitUrl={fallbackPortraitUrl}
                filterCss={previewFilterOn ? inspectedPreset.previewFilterCss : undefined}
                upscaleCrisp={previewUpscaleOn}
              />
            </div>

            <div
              className="absolute inset-0"
              style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
            >
              <PreviewCanvas
                customImage={customImage}
                portraitUrl={fallbackPortraitUrl}
                filterCss={leftBase === 'filter' ? inspectedPreset.previewFilterCss : undefined}
                upscaleCrisp={leftBase !== 'original'}
              />
            </div>

            <div
              className="pointer-events-none absolute inset-y-0 w-[1.5px] bg-white/85 shadow-[0_0_12px_rgba(0,0,0,0.9)]"
              style={{ left: `${splitPct}%` }}
            >
              <div className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 flex h-8 w-8 items-center justify-center rounded-full border border-white/40 bg-[#0D0E12]/85 text-xs font-mono text-[#ECEFF6] shadow-lg backdrop-blur-md">
                ||
              </div>
            </div>

            <span className="pointer-events-none absolute left-3 top-3 rounded-md bg-[#0D0E12]/80 px-2.5 py-1 text-[11px] font-medium text-[#ECEFF6] backdrop-blur-md">
              {leftLabel}
            </span>
            <span className="pointer-events-none absolute right-3 top-3 rounded-md bg-[#0D0E12]/80 px-2.5 py-1 text-[11px] font-semibold text-[#ECEFF6] backdrop-blur-md">
              {rightLabel}
            </span>

            <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 to-transparent py-2 text-center text-[11px] text-[#9BA3B5]">
              {t('dragToCompare')}
            </div>
          </div>
        </div>

        {/* Preset Inspector Column */}
        <div className="xl:col-span-5 flex flex-col justify-between space-y-4 py-1">
          <div className="space-y-3.5">
            <div className="flex items-baseline gap-2.5 flex-wrap">
              <h3 className="font-display text-2xl font-bold text-[#ECEFF6]">
                {inspectedText.name}
              </h3>
              <span className="text-xs text-[#9BA3B5]">
                {(inspectedPreset.tags || ['Preset']).join(' · ')}
              </span>
            </div>

            <p className="text-[13px] leading-relaxed text-[#9BA3B5]">{inspectedText.desc}</p>

            <div className="flex flex-wrap gap-1.5">
              {(inspectedPreset.effects || ['Sharpening', 'Color grading']).map((fx) => (
                <span
                  key={fx}
                  className="rounded-md border border-[rgba(215,224,242,0.08)] bg-[#161820] px-2.5 py-1 text-[11px] text-[#9BA3B5]"
                >
                  {fx}
                </span>
              ))}
            </div>

            <div className="grid grid-cols-3 divide-x divide-[rgba(215,224,242,0.07)] rounded-[12px] border border-[rgba(215,224,242,0.08)] bg-[#14161E] p-3">
              <div className="pr-2">
                <div className="text-[10px] text-[#5E6576]">{t('bestFor')}</div>
                <div className="mt-1 text-xs font-semibold text-[#ECEFF6] truncate">
                  {inspectedText.bestFor}
                </div>
              </div>
              <div className="px-3">
                <div className="text-[10px] text-[#5E6576]">{t('perfCost')}</div>
                <div className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-[#ECEFF6]">
                  <span>
                    {inspectedPreset.perfCost === 1
                      ? t('costLow')
                      : inspectedPreset.perfCost === 3
                        ? t('costHigh')
                        : t('costMedium')}
                  </span>
                  <PerfBars cost={inspectedPreset.perfCost || 2} />
                </div>
              </div>
              <div className="pl-3">
                <div className="text-[10px] text-[#5E6576]">{t('inGameKeys')}</div>
                <div className="mt-1 text-xs font-mono text-[#D4AF6A]">
                  Home • {settings?.effectToggleKey || 'F6'}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 rounded-[10px] border border-[rgba(215,224,242,0.07)] bg-[#14161E] px-3.5 py-2 text-[11px]">
              <div className="truncate text-[#9BA3B5]">
                {t('comparing')} <strong className="text-[#ECEFF6]">{leftLabel}</strong> →{' '}
                <strong className="text-[#ECEFF6]">{rightLabel}</strong>
              </div>
              <span className="shrink-0 text-[10px] text-[#5E6576]">{t('pasteHint')}</span>
            </div>
          </div>

          {/* Chamfered Action Buttons */}
          <div className="space-y-2.5 pt-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={handleApplyInspectedPreset}
                className="btn-chamfer-gold inline-flex items-center gap-2 px-5 py-2.5 text-xs tracking-wide disabled:opacity-50"
              >
                {busy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : isCurrentPresetApplied ? (
                  <Check className="h-3.5 w-3.5 stroke-[2.5]" />
                ) : null}
                <span>{isCurrentPresetApplied ? t('presetActive') : t('applyPreset')}</span>
              </button>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="btn-chamfer-ghost inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium"
              >
                <ImageIcon className="h-3.5 w-3.5 text-[#D4AF6A]" />
                <span>{t('changeImage')}</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {customImage && (
                <button
                  type="button"
                  onClick={resetCustomImage}
                  className="btn-chamfer-ghost inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[11px]"
                >
                  <RotateCcw className="h-3 w-3 text-[#9BA3B5]" />
                  <span>{t('resetImage')}</span>
                </button>
              )}

              <button
                type="button"
                disabled={busy}
                onClick={handleImportIni}
                className="btn-obsidian inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px]"
              >
                <Upload className="h-3 w-3 text-[#D4AF6A]" />
                <span>{t('importIni')}</span>
              </button>

              {config?.win64PluginsPath && (
                <button
                  type="button"
                  onClick={() => window.silverium.openPath(config.win64PluginsPath)}
                  className="btn-obsidian inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px]"
                >
                  <FolderOpen className="h-3 w-3 text-[#9BA3B5]" />
                  <span>{t('shadersFolder')}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Category Filter Pills + Original Active Toggle */}
      <div className="space-y-3 pt-2 border-t border-[rgba(215,224,242,0.07)]">
        <div className="flex flex-wrap items-center gap-2">
          {GALLERY_CATEGORIES.map((cat) => {
            const active = selectedCategory === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCategory(cat.id)}
                className={`rounded-full border px-3.5 py-1 text-xs font-medium transition ${
                  active
                    ? 'border-[#D4AF6A]/65 bg-[#D4AF6A]/16 text-[#f3d999]'
                    : 'border-[rgba(215,224,242,0.09)] bg-[#14161E] text-[#9BA3B5] hover:border-[rgba(215,224,242,0.2)] hover:text-[#ECEFF6]'
                }`}
              >
                {t(cat.labelKey)}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              updateSetting(
                { reshadeEnabled: !settings?.reshadeEnabled },
                settings?.reshadeEnabled ? t('originalActiveOff') : inspectedText.name
              )
            }
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[11px] font-medium transition ${
              !settings?.reshadeEnabled
                ? 'border-[#D4AF6A]/45 bg-[#D4AF6A]/12 text-[#f3d999]'
                : 'border-[rgba(215,224,242,0.09)] bg-[#14161E] text-[#9BA3B5] hover:text-[#ECEFF6]'
            }`}
          >
            <Power className="h-3 w-3" />
            <span>
              {!settings?.reshadeEnabled
                ? t('originalActiveOff')
                : `${t('statusActive')}: ${
                    getLocalizedPresetText(
                      presets.find((p) => p.fileName === settings?.activePresetFile) ||
                        inspectedPreset
                    ).name
                  }`}
            </span>
          </button>

          <div className="flex items-center gap-1.5 text-[11px] text-[#9BA3B5]">
            <Sliders className="h-3 w-3 text-[#D4AF6A]" />
            <span>{t('toggleKey')}</span>
            {(['F6', 'ScrollLock', 'End'] as const).map((k) => (
              <button
                key={k}
                type="button"
                disabled={busy}
                onClick={() => updateSetting({ effectToggleKey: k })}
                className={`rounded px-2 py-0.5 font-mono text-[10px] border transition ${
                  (settings?.effectToggleKey || 'F6') === k
                    ? 'border-[#D4AF6A]/50 bg-[#D4AF6A]/16 text-[#f3d999]'
                    : 'border-[rgba(215,224,242,0.08)] bg-[#14161E] text-[#9BA3B5]'
                }`}
              >
                {k}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 3-Column 16:9 Preset Thumbnail Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 pb-2">
        {filteredPresets.map((preset) => {
          const isInspected = inspectedPreset.fileName === preset.fileName;
          const isLiveActive =
            Boolean(settings?.reshadeEnabled) && settings?.activePresetFile === preset.fileName;
          const pText = getLocalizedPresetText(preset);

          return (
            <div
              key={preset.id}
              onClick={() => setInspectedPresetFile(preset.fileName)}
              onDoubleClick={() => {
                setInspectedPresetFile(preset.fileName);
                void updateSetting(
                  { reshadeEnabled: true, activePresetFile: preset.fileName },
                  pText.name
                );
              }}
              className={`group cursor-pointer overflow-hidden rounded-[12px] border bg-[#161820] transition-all ${
                isInspected
                  ? 'border-[#D4AF6A]/65 ring-1 ring-[#D4AF6A]/30 shadow-lg'
                  : 'border-[rgba(215,224,242,0.07)] hover:border-[rgba(212,175,106,0.35)]'
              }`}
            >
              <div className="relative aspect-[16/9] w-full overflow-hidden bg-[#0D0E12]">
                <PreviewCanvas
                  customImage={customImage}
                  portraitUrl={fallbackPortraitUrl}
                  filterCss={preset.previewFilterCss}
                  upscaleCrisp={true}
                />

                <div className="absolute left-2.5 top-2.5 flex items-center gap-1.5">
                  {preset.tags?.[0] && (
                    <span className="rounded bg-[#0D0E12]/80 px-2 py-0.5 text-[10px] font-semibold text-[#93ddfd] backdrop-blur-md">
                      {preset.tags[0]}
                    </span>
                  )}
                  <span className="rounded bg-[#0D0E12]/80 px-2 py-0.5 text-[10px] font-semibold text-[#9ef0c0] backdrop-blur-md">
                    {preset.builtIn ? 'FX + DLSS' : '.INI'}
                  </span>
                </div>

                <div className="absolute right-2.5 top-2.5 rounded bg-[#0D0E12]/80 px-2 py-1 backdrop-blur-md">
                  <PerfBars cost={preset.perfCost || 2} />
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span
                      className="h-2 w-2 rounded-full shrink-0"
                      style={{ backgroundColor: preset.accentHex || '#D4AF6A' }}
                    />
                    <span className="truncate text-xs font-semibold text-[#ECEFF6]">
                      {pText.name}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-[#9BA3B5]">
                    {pText.bestFor}
                  </div>
                </div>

                {isLiveActive ? (
                  <span className="shrink-0 rounded-full border border-[#5CC48A]/45 bg-[#5CC48A]/14 px-2 py-0.5 text-[10px] font-semibold text-[#5CC48A]">
                    {t('statusActive')}
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={(e) => {
                      e.stopPropagation();
                      setInspectedPresetFile(preset.fileName);
                      void updateSetting(
                        { reshadeEnabled: true, activePresetFile: preset.fileName },
                        pText.name
                      );
                    }}
                    className="shrink-0 rounded-md border border-[rgba(215,224,242,0.12)] bg-[#1D202A] px-2.5 py-1 text-[10px] font-semibold text-[#ECEFF6] opacity-0 transition group-hover:opacity-100 hover:border-[#D4AF6A]/50 hover:text-[#f3d999]"
                  >
                    {t('applyShort')}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}