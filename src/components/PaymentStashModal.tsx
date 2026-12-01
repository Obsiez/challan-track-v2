import React, { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  AtSign,
  BookUser,
  Check,
  ClipboardPenLine,
  Copy,
  Download,
  ImagePlus,
  Landmark,
  Pencil,
  Plus,
  QrCode,
  RefreshCw,
  ScanLine,
  SmartphoneNfc,
  Trash2,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { toast } from 'sonner';
import {
  BankAccountEntry,
  MfsAccountEntry,
  MfsPresetProviderId,
  PaymentStashProfile,
} from '../types';
import { triggerHaptic } from '../lib/haptics';
import {
  buildPaymentStashUrl,
  cleanMfsNumberInput,
  fetchPaymentStashForViewer,
  getBankLogoUrl,
  getDefaultPaymentStash,
  getMfsLogoUrl,
  getMfsPresetMeta,
  getOwnerQrId,
  isValidMfsEntry,
  loadLocalPaymentStash,
  MFS_PRESETS,
  parseBankDetailsText,
  ParsedQrRouteTarget,
  resolvePaymentDetailsByQrId,
  savePaymentStash,
} from '../lib/paymentStash';
import { cleanBangladeshiPhone } from '../lib/phoneUtils';
import { optimizeTagLogoImage } from '../lib/tagSystem';
import { Language } from '../lib/translations';
import ContactNumberPickerModal from './ContactNumberPickerModal';
import ModalPortal, { useModalScrollLock } from './ModalPortal';
import { NativeBankPicker } from './NativePickers';

interface PaymentStashModalProps {
  isOpen: boolean;
  onClose: () => void;
  ownerUid: string;
  ownerName: string;
  ownerPhotoUrl?: string | null;
  lang: Language;
  onOpenScanner: () => void;
  onOpenTarget: (target: ParsedQrRouteTarget) => void;
}

export default function PaymentStashModal({
  isOpen,
  onClose,
  ownerUid,
  ownerName,
  ownerPhotoUrl,
  lang,
  onOpenScanner,
  onOpenTarget,
}: PaymentStashModalProps) {
  useModalScrollLock(isOpen);

  const [activeTab, setActiveTab] = useState<'qr' | 'manage'>('qr');
  const [profile, setProfile] = useState<PaymentStashProfile>(() =>
    loadLocalPaymentStash(ownerUid) || getDefaultPaymentStash(ownerUid, ownerName, ownerPhotoUrl)
  );
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [cloudRuleNotice, setCloudRuleNotice] = useState(false);
  const [copiedId, setCopiedId] = useState(false);

  // Press-and-hold drag reorder state for saved MFS / Bank cards
  const [dragReorder, setDragReorder] = useState<{
    kind: 'mfs' | 'bank';
    id: string;
    sourceIndex: number;
    targetIndex: number;
    deltaY: number;
    stepHeight: number;
    slotOffsetTop: number;
    cardHeight: number;
  } | null>(null);
  const mfsListRef = useRef<HTMLDivElement>(null);
  const bankListRef = useRef<HTMLDivElement>(null);
  const mfsCardRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const bankCardRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const holdTimerRef = useRef<number | null>(null);
  const dragSessionRef = useRef<{
    kind: 'mfs' | 'bank';
    id: string;
    sourceIndex: number;
    targetIndex: number;
    startX: number;
    startY: number;
    active: boolean;
    stepHeight: number;
    cardHeight: number;
    listTop: number;
    slots: Array<{ top: number; midY: number }>;
  } | null>(null);
  const profileRef = useRef(profile);
  profileRef.current = profile;

  // Enter QR ID dedicated popup modal
  const [showEnterQrIdModal, setShowEnterQrIdModal] = useState(false);
  const [enteredQrId, setEnteredQrId] = useState('');
  const [resolvingQrId, setResolvingQrId] = useState(false);

  // Delete confirmation state
  const [pendingDelete, setPendingDelete] = useState<{
    kind: 'mfs' | 'bank';
    id: string;
    label: string;
  } | null>(null);

  // MFS Form State
  const [showMfsForm, setShowMfsForm] = useState(false);
  const [isSavingMfs, setIsSavingMfs] = useState(false);
  const [editingMfsId, setEditingMfsId] = useState<string | null>(null);
  const [mfsProvider, setMfsProvider] = useState<MfsPresetProviderId>('bkash');
  const [mfsCustomName, setMfsCustomName] = useState('');
  const [mfsCustomLogoUrl, setMfsCustomLogoUrl] = useState<string | null>(null);
  const [mfsNumber, setMfsNumber] = useState('');
  const mfsLogoInputRef = useRef<HTMLInputElement>(null);

  // Contact Picker State (for MFS number)
  const [pendingContactChoice, setPendingContactChoice] = useState<{
    contactName: string;
    numbers: string[];
  } | null>(null);

  // Bank Form State
  const [showBankForm, setShowBankForm] = useState(false);
  const [isSavingBank, setIsSavingBank] = useState(false);
  const [editingBankId, setEditingBankId] = useState<string | null>(null);
  const [bankId, setBankId] = useState('');
  const [bankName, setBankName] = useState('');
  const [bankLogoUrl, setBankLogoUrl] = useState<string | null>(null);
  const [accountName, setAccountName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [branchName, setBranchName] = useState('');
  const [routingNumber, setRoutingNumber] = useState('');
  const [autoFillCue, setAutoFillCue] = useState(false);
  const autoFillTimerRef = useRef<number | null>(null);
  const bankLogoInputRef = useRef<HTMLInputElement>(null);

  // Clean up any pending auto-fill / drag timers on unmount
  useEffect(() => {
    return () => {
      if (autoFillTimerRef.current !== null) {
        window.clearTimeout(autoFillTimerRef.current);
      }
      if (holdTimerRef.current !== null) {
        window.clearTimeout(holdTimerRef.current);
      }
    };
  }, []);

  // Global press-and-hold drag listeners for MFS & Bank reordering
  useEffect(() => {
    const cancelPendingOrEndDrag = (commit: boolean) => {
      if (holdTimerRef.current !== null) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
      const session = dragSessionRef.current;
      dragSessionRef.current = null;
      setDragReorder(null);

      if (!commit || !session || !session.active) return;
      if (session.targetIndex === session.sourceIndex) return;

      const cur = profileRef.current;
      if (session.kind === 'mfs') {
        const nextList = [...cur.mfsAccounts];
        const [moved] = nextList.splice(session.sourceIndex, 1);
        if (moved) {
          nextList.splice(session.targetIndex, 0, moved);
          triggerHaptic('single');
          persistProfile({ ...cur, mfsAccounts: nextList });
        }
      } else {
        const nextList = [...cur.bankAccounts];
        const [moved] = nextList.splice(session.sourceIndex, 1);
        if (moved) {
          nextList.splice(session.targetIndex, 0, moved);
          triggerHaptic('single');
          persistProfile({ ...cur, bankAccounts: nextList });
        }
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const session = dragSessionRef.current;
      if (!session) return;

      if (!session.active) {
        const dist = Math.hypot(e.clientX - session.startX, e.clientY - session.startY);
        if (dist > 8) {
          cancelPendingOrEndDrag(false);
        }
        return;
      }

      const deltaY = e.clientY - session.startY;
      const draggedCenterY =
        session.slots[session.sourceIndex].midY + deltaY;

      let nextTarget = session.sourceIndex;
      for (let i = 0; i < session.slots.length; i++) {
        if (draggedCenterY > session.slots[i].midY) {
          nextTarget = i;
        }
      }
      // Adjust for upward drag past earlier midpoints
      if (draggedCenterY < session.slots[session.sourceIndex].midY) {
        nextTarget = session.sourceIndex;
        for (let i = session.sourceIndex - 1; i >= 0; i--) {
          if (draggedCenterY < session.slots[i].midY) {
            nextTarget = i;
          }
        }
      }

      if (nextTarget !== session.targetIndex) {
        session.targetIndex = nextTarget;
        triggerHaptic('tick');
      }

      const targetSlot = session.slots[nextTarget];
      const slotOffsetTop = targetSlot
        ? Math.max(0, targetSlot.top - session.listTop)
        : 0;

      setDragReorder({
        kind: session.kind,
        id: session.id,
        sourceIndex: session.sourceIndex,
        targetIndex: nextTarget,
        deltaY,
        stepHeight: session.stepHeight,
        slotOffsetTop,
        cardHeight: session.cardHeight,
      });
    };

    const onTouchMove = (e: TouchEvent) => {
      if (dragSessionRef.current?.active) {
        e.preventDefault();
      }
    };

    const onPointerUp = () => cancelPendingOrEndDrag(true);
    const onPointerCancel = () => cancelPendingOrEndDrag(false);

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
    };
  }, []);

  const startCardHoldDrag = (
    e: React.PointerEvent<HTMLDivElement>,
    kind: 'mfs' | 'bank',
    id: string,
    index: number
  ) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement | null)?.closest('button')) return;

    const list = kind === 'mfs' ? profile.mfsAccounts : profile.bankAccounts;
    if (list.length <= 1) return;

    const listEl = kind === 'mfs' ? mfsListRef.current : bankListRef.current;
    const refsMap = kind === 'mfs' ? mfsCardRefs.current : bankCardRefs.current;
    if (!listEl) return;

    const listRect = listEl.getBoundingClientRect();
    const slots = list.map((item) => {
      const el = refsMap.get(item.id);
      const rect = el ? el.getBoundingClientRect() : listRect;
      return {
        top: rect.top,
        midY: rect.top + rect.height / 2,
        height: rect.height,
      };
    });

    const sourceSlot = slots[index];
    if (!sourceSlot) return;

    const gap = slots.length > 1 ? Math.max(0, slots[1].top - (slots[0].top + slots[0].height)) : 8;
    const stepHeight = sourceSlot.height + (gap || 8);

    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
    }

    const startX = e.clientX;
    const startY = e.clientY;
    dragSessionRef.current = {
      kind,
      id,
      sourceIndex: index,
      targetIndex: index,
      startX,
      startY,
      active: false,
      stepHeight,
      cardHeight: sourceSlot.height,
      listTop: listRect.top,
      slots: slots.map((s) => ({ top: s.top, midY: s.midY })),
    };

    holdTimerRef.current = window.setTimeout(() => {
      holdTimerRef.current = null;
      const session = dragSessionRef.current;
      if (!session || session.id !== id || session.kind !== kind) return;
      session.active = true;
      triggerHaptic('medium');
      setDragReorder({
        kind,
        id,
        sourceIndex: index,
        targetIndex: index,
        deltaY: 0,
        stepHeight,
        slotOffsetTop: Math.max(0, sourceSlot.top - listRect.top),
        cardHeight: sourceSlot.height,
      });
    }, 240);
  };

  // Always open on "My QR & Panel" whenever modal opens
  useEffect(() => {
    if (!isOpen) return;
    if (autoFillTimerRef.current !== null) {
      window.clearTimeout(autoFillTimerRef.current);
      autoFillTimerRef.current = null;
    }
    setAutoFillCue(false);
    setActiveTab('qr');
    setShowEnterQrIdModal(false);
    setEnteredQrId('');
    setPendingDelete(null);
    setShowMfsForm(false);
    setShowBankForm(false);

    let active = true;
    const local = loadLocalPaymentStash(ownerUid);
    const initial = local || getDefaultPaymentStash(ownerUid, ownerName, ownerPhotoUrl);
    const syncedOwner: PaymentStashProfile = {
      ...initial,
      ownerUid,
      qrId: initial.qrId || getOwnerQrId(ownerUid),
      ownerName: ownerName || initial.ownerName,
      ownerPhotoUrl: ownerPhotoUrl ?? initial.ownerPhotoUrl ?? null,
    };
    setProfile(syncedOwner);

    fetchPaymentStashForViewer(ownerUid, syncedOwner).then((fetched) => {
      if (!active || !fetched) return;
      const merged: PaymentStashProfile = {
        ...fetched,
        ownerUid,
        qrId: fetched.qrId || getOwnerQrId(ownerUid),
        ownerName: ownerName || fetched.ownerName,
        ownerPhotoUrl: ownerPhotoUrl ?? fetched.ownerPhotoUrl ?? null,
      };
      setProfile(merged);

      const photoUpdated = Boolean(ownerPhotoUrl && fetched.ownerPhotoUrl !== ownerPhotoUrl);
      const nameUpdated = Boolean(ownerName && fetched.ownerName !== ownerName);
      if (photoUpdated || nameUpdated) {
        savePaymentStash(merged).catch(() => {});
      }
    });

    return () => {
      active = false;
    };
  }, [isOpen, ownerUid, ownerName, ownerPhotoUrl]);

  const qrId = profile.qrId || getOwnerQrId(ownerUid);

  const qrUrl = useMemo(() => {
    const includeFallback =
      ownerUid === 'local-guest-session' ||
      cloudRuleNotice ||
      profile.mfsAccounts.length + profile.bankAccounts.length > 0;
    return buildPaymentStashUrl(profile, includeFallback);
  }, [profile, ownerUid, cloudRuleNotice]);

  useEffect(() => {
    if (!isOpen || !qrUrl) return;
    let active = true;
    QRCode.toDataURL(qrUrl, {
      width: 560,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#090D14',
        light: '#FFFFFF',
      },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isOpen, qrUrl]);

  const persistProfile = async (next: PaymentStashProfile) => {
    const normalized: PaymentStashProfile = {
      ...next,
      ownerUid,
      qrId: next.qrId || getOwnerQrId(ownerUid),
      ownerName: ownerName || next.ownerName,
      ownerPhotoUrl: ownerPhotoUrl ?? next.ownerPhotoUrl ?? null,
      updatedAt: new Date().toISOString(),
    };
    setProfile(normalized);
    const res = await savePaymentStash(normalized);
    if (res.publicPermissionDenied) {
      setCloudRuleNotice(true);
    } else if (res.cloudPublicSynced) {
      setCloudRuleNotice(false);
    }
  };

  /* -------------------- Custom Logo Upload Helper -------------------- */
  const handleLogoUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
    onResult: (dataUrl: string) => void
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const optimized = await optimizeTagLogoImage(file);
      onResult(optimized.dataUrl);
      triggerHaptic('single');
    } catch {
      toast.error(lang === 'bn' ? 'লোগো ছবিটি আপলোড করা যায়নি' : 'Failed to process logo image');
    }
  };

  /* -------------------- MFS Handlers -------------------- */
  const resetMfsForm = () => {
    setEditingMfsId(null);
    setMfsProvider('bkash');
    setMfsCustomName('');
    setMfsCustomLogoUrl(null);
    setMfsNumber('');
    setShowMfsForm(false);
  };

  const openEditMfs = (entry: MfsAccountEntry) => {
    triggerHaptic('tick');
    resetBankForm();
    setEditingMfsId(entry.id);
    setMfsProvider(entry.provider);
    setMfsCustomName(entry.customName || '');
    setMfsCustomLogoUrl(entry.provider === 'other' ? (entry.customLogoUrl || null) : null);
    setMfsNumber(entry.number);
    setShowMfsForm(true);
  };

  const handleSaveMfs = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingMfs) return;
    const cleanedNum = cleanMfsNumberInput(mfsNumber, mfsProvider);
    const validation = isValidMfsEntry({
      provider: mfsProvider,
      number: cleanedNum,
      customName: mfsCustomName,
    });
    if (!validation.valid) {
      toast.error(lang === 'bn' ? validation.reasonBn : validation.reasonEn);
      return;
    }

    const nextEntry: MfsAccountEntry = {
      id: editingMfsId || `mfs_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      provider: mfsProvider,
      number: cleanedNum,
      customName: mfsProvider === 'other' ? mfsCustomName.trim() : undefined,
      customLogoUrl: mfsProvider === 'other' ? (mfsCustomLogoUrl || undefined) : undefined,
    };

    const nextList = editingMfsId
      ? profile.mfsAccounts.map((m) => (m.id === editingMfsId ? nextEntry : m))
      : [...profile.mfsAccounts, nextEntry];

    triggerHaptic('single');
    setIsSavingMfs(true);
    try {
      await Promise.all([
        persistProfile({ ...profile, mfsAccounts: nextList }),
        new Promise((resolve) => window.setTimeout(resolve, 220)),
      ]);
      resetMfsForm();
    } finally {
      setIsSavingMfs(false);
    }
  };

  const handlePickMfsContact = async () => {
    triggerHaptic('soft');
    if (typeof navigator !== 'undefined' && 'contacts' in navigator && (navigator as any).contacts?.select) {
      try {
        const contacts = await (navigator as any).contacts.select(['name', 'tel'], { multiple: false });
        if (contacts && contacts.length > 0) {
          const contact = contacts[0];
          const rawName = (contact.name && contact.name[0]) ? contact.name[0] : '';
          const rawTels: string[] = contact.tel || [];
          const cleanedNumbers = Array.from(
            new Set(rawTels.map((n) => cleanBangladeshiPhone(n)).filter((n) => n.length > 0))
          );

          if (cleanedNumbers.length === 0) {
            toast.error(lang === 'bn' ? 'কোনো ফোন নম্বর পাওয়া যায়নি।' : 'No phone number found in this contact.');
            return;
          }

          if (cleanedNumbers.length > 1) {
            triggerHaptic('single');
            setPendingContactChoice({
              contactName: rawName,
              numbers: cleanedNumbers,
            });
            return;
          }

          const cleanedNum = cleanMfsNumberInput(cleanedNumbers[0], mfsProvider);
          setMfsNumber(cleanedNum);
          if (mfsProvider === 'rocket' && cleanedNum.length < 12) {
            toast.info(
              lang === 'bn'
                ? 'রকেটের শেষ ১ ডিজিট যোগ করুন'
                : 'Please add the remaining Rocket digit'
            );
          }
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          toast.error(lang === 'bn' ? 'কন্টাক্ট থেকে নম্বর নেওয়া যায়নি' : 'Could not access contacts');
        }
      }
    } else {
      toast.info(
        lang === 'bn'
          ? 'কন্টাক্ট পিকার শুধুমাত্র মোবাইল ব্রাউজারে কাজ করে।'
          : 'Contact picker is supported on mobile browsers.'
      );
    }
  };

  /* -------------------- Bank Handlers -------------------- */
  const resetBankForm = () => {
    setEditingBankId(null);
    setBankId('');
    setBankName('');
    setBankLogoUrl(null);
    setAccountName('');
    setAccountNumber('');
    setBranchName('');
    setRoutingNumber('');
    setAutoFillCue(false);
    if (autoFillTimerRef.current !== null) {
      window.clearTimeout(autoFillTimerRef.current);
      autoFillTimerRef.current = null;
    }
    setShowBankForm(false);
  };

  const openEditBank = (entry: BankAccountEntry) => {
    triggerHaptic('tick');
    resetMfsForm();
    setEditingBankId(entry.id);
    setBankId(entry.bankId);
    setBankName(entry.bankName);
    setBankLogoUrl(entry.bankId === 'custom' ? (entry.logoUrl || null) : null);
    setAccountName(entry.accountName);
    setAccountNumber(entry.accountNumber);
    setBranchName(entry.branchName || '');
    setRoutingNumber(entry.routingNumber || '');
    setAutoFillCue(false);
    setShowBankForm(true);
  };

  const handlePasteBankFromClipboard = async () => {
    triggerHaptic('single');
    try {
      const clip = await navigator.clipboard.readText();
      if (!clip || !clip.trim()) {
        toast.info(lang === 'bn' ? 'ক্লিপবোর্ড খালি রয়েছে' : 'Clipboard is empty');
        return;
      }
      const parsed = parseBankDetailsText(clip);
      if (parsed.fieldsFound === 0) {
        toast.error(
          lang === 'bn'
            ? 'ক্লিপবোর্ডে ব্যাংকের কোনো তথ্য শনাক্ত করা যায়নি।'
            : 'No recognizable bank details found in clipboard.'
        );
        return;
      }
      if (parsed.bankName) {
        setBankId(parsed.bankId);
        setBankName(parsed.bankName);
        if (parsed.bankId !== 'custom') setBankLogoUrl(null);
      }
      if (parsed.accountName) setAccountName(parsed.accountName);
      if (parsed.accountNumber) setAccountNumber(parsed.accountNumber);
      if (parsed.branchName) setBranchName(parsed.branchName);
      if (parsed.routingNumber) setRoutingNumber(parsed.routingNumber);

      if (autoFillTimerRef.current !== null) {
        window.clearTimeout(autoFillTimerRef.current);
      }
      setAutoFillCue(true);
      autoFillTimerRef.current = window.setTimeout(() => {
        setAutoFillCue(false);
        autoFillTimerRef.current = null;
      }, 2200);
      triggerHaptic('double');
    } catch {
      toast.error(
        lang === 'bn'
          ? 'ক্লিপবোর্ড পড়া যায়নি। অনুগ্রহ করে ব্রাউজারের পেস্ট অনুমতি দিন।'
          : 'Unable to read clipboard. Please allow clipboard access.'
      );
    }
  };

  const handleSaveBank = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingBank) return;
    if (!bankName.trim() || !accountName.trim() || !accountNumber.trim()) {
      toast.error(
        lang === 'bn'
          ? 'ব্যাংকের নাম, অ্যাকাউন্টের নাম এবং অ্যাকাউন্ট নম্বর আবশ্যক।'
          : 'Bank name, account name, and account number are required.'
      );
      return;
    }

    const effectiveBankId = bankId || 'custom';
    const nextEntry: BankAccountEntry = {
      id: editingBankId || `bank_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      bankId: effectiveBankId,
      bankName: bankName.trim(),
      accountName: accountName.trim(),
      accountNumber: accountNumber.trim(),
      branchName: branchName.trim() || undefined,
      routingNumber: routingNumber.trim() || undefined,
      logoUrl: effectiveBankId === 'custom' ? (bankLogoUrl || undefined) : undefined,
    };

    const nextList = editingBankId
      ? profile.bankAccounts.map((b) => (b.id === editingBankId ? nextEntry : b))
      : [...profile.bankAccounts, nextEntry];

    triggerHaptic('single');
    setIsSavingBank(true);
    try {
      await Promise.all([
        persistProfile({ ...profile, bankAccounts: nextList }),
        new Promise((resolve) => window.setTimeout(resolve, 220)),
      ]);
      resetBankForm();
    } finally {
      setIsSavingBank(false);
    }
  };

  /* -------------------- Confirmed Delete -------------------- */
  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    triggerHaptic('medium');
    if (pendingDelete.kind === 'mfs') {
      const nextList = profile.mfsAccounts.filter((m) => m.id !== pendingDelete.id);
      setPendingDelete(null);
      await persistProfile({ ...profile, mfsAccounts: nextList });
    } else {
      const nextList = profile.bankAccounts.filter((b) => b.id !== pendingDelete.id);
      setPendingDelete(null);
      await persistProfile({ ...profile, bankAccounts: nextList });
    }
  };

  /* -------------------- QR ID Copy, Enter ID Popup & Save QR -------------------- */
  const handleCopyQrId = async () => {
    triggerHaptic('single');
    try {
      await navigator.clipboard.writeText(qrId);
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 1800);
    } catch {
      toast.error(lang === 'bn' ? 'কপি করা যায়নি' : 'Failed to copy QR ID');
    }
  };

  const handleOpenByQrId = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = enteredQrId.trim();
    if (!raw || resolvingQrId) return;
    triggerHaptic('single');
    setResolvingQrId(true);
    try {
      const target = await resolvePaymentDetailsByQrId(raw);
      if (target) {
        setShowEnterQrIdModal(false);
        setEnteredQrId('');
        onOpenTarget(target);
      } else {
        toast.error(
          lang === 'bn'
            ? 'এই QR আইডির কোনো তথ্য পাওয়া যায়নি।'
            : 'No payment details found for this QR ID.'
        );
      }
    } finally {
      setResolvingQrId(false);
    }
  };

  const handleDownloadQrCard = async () => {
    if (!qrDataUrl) return;
    triggerHaptic('double');
    try {
      if ((document as any).fonts?.ready) {
        await (document as any).fonts.ready.catch(() => {});
      }

      const cardW = 720;
      const cardH = 880;
      const canvas = document.createElement('canvas');
      canvas.width = cardW;
      canvas.height = cardH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // Pure crisp white background with NO outer border
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, cardW, cardH);

      const drawRoundedRect = (x: number, y: number, w: number, h: number, r: number) => {
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.lineTo(x + w - r, y);
        ctx.quadraticCurveTo(x + w, y, x + w, y + r);
        ctx.lineTo(x + w, y + h - r);
        ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
        ctx.lineTo(x + r, y + h);
        ctx.quadraticCurveTo(x, y + h, x, y + h - r);
        ctx.lineTo(x, y + r);
        ctx.quadraticCurveTo(x, y, x + r, y);
        ctx.closePath();
      };

      // Editorial Header
      ctx.fillStyle = '#64748B';
      ctx.font = '600 17px "Manrope", "Inter", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('PAYMENT DETAILS', cardW / 2, 102);

      // Owner Display Name
      ctx.fillStyle = '#090D14';
      ctx.font = '800 38px "Bricolage Grotesque", "Manrope", system-ui, sans-serif';
      const displayTitle = (profile.ownerName || 'Challan Track').slice(0, 28);
      ctx.fillText(displayTitle, cardW / 2, 154);

      // Border kept ONLY around the QR box
      drawRoundedRect(130, 198, 460, 460, 28);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#E2E8F0';
      ctx.stroke();

      const qrImg = new Image();
      qrImg.onload = () => {
        ctx.drawImage(qrImg, 152, 220, 416, 416);

        ctx.fillStyle = '#090D14';
        ctx.font = '500 22px "JetBrains Mono", "IBM Plex Mono", monospace';
        ctx.fillText(qrId, cardW / 2, 728);

        ctx.fillStyle = '#94A3B8';
        ctx.font = '500 17px "Manrope", system-ui, sans-serif';
        ctx.fillText('Challan Track', cardW / 2, 774);

        const link = document.createElement('a');
        link.download = `Payment_QR_${(profile.ownerName || 'Owner').replace(/\s+/g, '_')}.png`;
        link.href = canvas.toDataURL('image/png');
        link.click();
        toast.success(lang === 'bn' ? 'QR সেভ করা হয়েছে' : 'QR saved');
      };
      qrImg.src = qrDataUrl;
    } catch {
      toast.error(lang === 'bn' ? 'QR সেভ করা যায়নি' : 'Could not save QR');
    }
  };

  const digitLen = cleanMfsNumberInput(mfsNumber, mfsProvider).length;

  return (
    <>
      <ModalPortal lockScroll={false}>
        {isOpen && (
          <div className="payment-details-surface fixed inset-0 z-[142] flex items-end sm:items-center justify-center p-0 sm:p-4 no-select overflow-hidden">
            <div
              className="absolute inset-0 bg-slate-950/60 dark:bg-black/75 animate-backdrop-blur"
              onClick={onClose}
            />
            <div
              onClick={(e) => e.stopPropagation()}
              className="animate-slide-up glass-modal w-full sm:max-w-xl rounded-t-[2rem] sm:rounded-[30px] border shadow-2xl overflow-hidden flex flex-col relative z-10 max-h-[92dvh]"
            >
                <div className="flex items-center justify-center pt-3 pb-1 sm:hidden shrink-0">
                  <div className="w-10 h-1 bg-slate-400/40 dark:bg-white/20 rounded-full" />
                </div>

                {/* Modal Header */}
                <div className="px-5 pt-3 sm:pt-5 pb-3.5 border-b border-slate-900/[0.06] dark:border-white/[0.06] flex items-center justify-between gap-2 shrink-0">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-9 h-9 rounded-2xl bg-slate-950 text-white dark:bg-white dark:text-slate-950 flex items-center justify-center shrink-0">
                      <QrCode className="w-4 h-4 stroke-[1.5]" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-display text-base font-bold text-slate-950 dark:text-white truncate">
                        {lang === 'bn' ? 'পেমেন্ট তথ্য' : 'Payment Details'}
                      </h3>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {profile.ownerName}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={onClose}
                    className="w-8 h-8 rounded-full bg-slate-900/[0.05] hover:bg-slate-900/[0.1] dark:bg-white/[0.06] dark:hover:bg-white/[0.12] text-slate-700 dark:text-white flex items-center justify-center cursor-pointer shrink-0"
                    aria-label="Close"
                  >
                    <X className="w-4 h-4 stroke-[1.35]" />
                  </button>
                </div>

                {/* Top Segmented Tabs */}
                <div className="px-4 sm:px-5 pt-3 shrink-0">
                  <div className="relative grid grid-cols-2 p-1 rounded-full bg-slate-900/[0.05] dark:bg-white/[0.06] border border-slate-900/[0.06] dark:border-white/[0.07]">
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute top-1 bottom-1 left-1 w-[calc(50%-4px)] rounded-full bg-white dark:bg-slate-800 shadow-xs transition-transform duration-250 ease-[cubic-bezier(0.22,1,0.36,1)]"
                      style={{
                        transform: `translate3d(${activeTab === 'manage' ? '100%' : '0%'}, 0, 0)`,
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('tick');
                        setActiveTab('qr');
                      }}
                      className={`relative z-10 py-2 rounded-full text-xs font-bold transition-colors cursor-pointer ${
                        activeTab === 'qr'
                          ? 'text-slate-950 dark:text-white'
                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {lang === 'bn' ? 'আমার QR ও প্যানেল' : 'My QR & Panel'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('tick');
                        setActiveTab('manage');
                      }}
                      className={`relative z-10 py-2 rounded-full text-xs font-bold transition-colors cursor-pointer ${
                        activeTab === 'manage'
                          ? 'text-slate-950 dark:text-white'
                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {lang === 'bn' ? 'সংরক্ষিত অ্যাকাউন্ট' : 'Saved Accounts'}
                    </button>
                  </div>
                </div>

                {/* Scrollable Body */}
                <div className="flex-1 min-h-0 overflow-y-auto hide-scrollbar p-4 sm:p-5 space-y-5">
                  {activeTab === 'qr' ? (
                    <div className="surface-subcard border rounded-3xl p-5 sm:p-6 flex flex-col items-center text-center space-y-4">
                      <div className="p-3.5 rounded-3xl bg-white shadow-sm border border-slate-200/80">
                        {qrDataUrl ? (
                          <img
                            src={qrDataUrl}
                            alt="Payment QR Code"
                            className="w-52 h-52 sm:w-56 sm:h-56 block rounded-xl"
                            draggable={false}
                          />
                        ) : (
                          <div className="w-52 h-52 sm:w-56 sm:h-56 flex items-center justify-center text-slate-400 text-xs">
                            {lang === 'bn' ? 'QR তৈরি হচ্ছে...' : 'Preparing QR...'}
                          </div>
                        )}
                      </div>

                      {/* Tap Anywhere on QR ID to Copy (No button background) */}
                      <button
                        type="button"
                        onClick={handleCopyQrId}
                        title={lang === 'bn' ? 'QR আইডি কপি করতে ট্যাপ করুন' : 'Tap to copy QR ID'}
                        className={`inline-flex items-center gap-2 py-1 px-1.5 cursor-pointer touch-press transition-colors ${
                          copiedId
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-700 hover:text-slate-950 dark:text-slate-200 dark:hover:text-white'
                        }`}
                      >
                        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          QR ID
                        </span>
                        <span
                          className={`font-mono text-xs font-medium tracking-wider ${
                            copiedId
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-slate-950 dark:text-white'
                          }`}
                        >
                          {qrId}
                        </span>
                        {copiedId ? (
                          <Check className="w-3.5 h-3.5 text-emerald-500 stroke-[1.75] shrink-0" />
                        ) : (
                          <Copy className="w-3.5 h-3.5 text-slate-400 dark:text-slate-400 stroke-[1.5] shrink-0" />
                        )}
                      </button>

                      <div className="space-y-1 max-w-xs">
                        <div className="font-display text-sm font-bold text-slate-950 dark:text-white">
                          {lang === 'bn'
                            ? 'পেমেন্ট তথ্য দেখতে QR স্ক্যান করুন'
                            : 'Scan to view payment details'}
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                          {lang === 'bn'
                            ? 'যেকোনো ফোনের ক্যামেরা দিয়ে এই QR কোড স্ক্যান করলে আপনার মোবাইল ব্যাংকিং ও ব্যাংক নম্বর সহজেই দেখা ও কপি করা যাবে।'
                            : 'Anyone can scan this QR code with their phone camera to view and copy your payment information.'}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center justify-center gap-2 w-full">
                        <button
                          type="button"
                          onClick={handleDownloadQrCard}
                          className="px-4 py-2 rounded-full surface-glass-interactive border text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5 cursor-pointer touch-press"
                        >
                          <Download className="w-3.5 h-3.5 stroke-[1.4]" />
                          <span>{lang === 'bn' ? 'QR সেভ' : 'Save QR'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic('tick');
                            setActiveTab('manage');
                          }}
                          className="px-4 py-2 rounded-full bg-slate-950 text-white dark:bg-white dark:text-slate-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer touch-press"
                        >
                          <Pencil className="w-3.5 h-3.5 stroke-[1.5]" />
                          <span>{lang === 'bn' ? 'তথ্য যোগ / এডিট' : 'Edit Info'}</span>
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('tick');
                          onOpenTarget({
                            ownerUid: profile.ownerUid,
                            inlineProfile: profile,
                            rawUrl: qrUrl,
                          });
                        }}
                        className="text-xs font-semibold text-slate-500 hover:text-slate-950 dark:text-slate-400 dark:hover:text-white underline underline-offset-4 cursor-pointer"
                      >
                        {lang === 'bn' ? 'পেমেন্ট প্রোফাইল প্রিভিউ দেখুন' : 'Preview Payment Details Page'}
                      </button>
                    </div>
                  ) : (
                    /* ================= MANAGE TAB ================= */
                    <div className="space-y-6">
                      {/* ---------- MFS SECTION ---------- */}
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2 px-1">
                          <div>
                            <h4 className="font-display text-sm font-bold text-slate-950 dark:text-white">
                              {lang === 'bn' ? 'মোবাইল ব্যাংকিং' : 'Mobile Banking'}
                            </h4>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              {lang === 'bn' ? 'আপনার মোবাইল ব্যাংকিং অ্যাকাউন্ট নম্বর যোগ করুন' : 'Add your mobile banking accounts'}
                            </p>
                          </div>
                          {!showMfsForm && (
                            <button
                              type="button"
                              onClick={() => {
                                triggerHaptic('single');
                                resetBankForm();
                                resetMfsForm();
                                setShowMfsForm(true);
                              }}
                              className="px-3 py-1.5 rounded-full bg-slate-950 text-white dark:bg-white dark:text-slate-950 text-xs font-bold flex items-center gap-1 cursor-pointer touch-press shrink-0"
                            >
                              <Plus className="w-3.5 h-3.5 stroke-[1.75]" />
                              <span>{lang === 'bn' ? 'যোগ করুন' : 'Add MFS'}</span>
                            </button>
                          )}
                        </div>

                        {/* Saved MFS List (Press & Hold to Reorder) */}
                        {profile.mfsAccounts.length > 0 && (
                          <div ref={mfsListRef} className="relative space-y-2">
                            {dragReorder?.kind === 'mfs' && (
                              <div
                                aria-hidden="true"
                                className="pointer-events-none absolute left-0 right-0 top-0 rounded-2xl border-2 border-dashed border-emerald-500/60 dark:border-emerald-400/60 bg-emerald-500/[0.06] dark:bg-emerald-400/[0.08] flex items-center justify-center transition-transform duration-150 ease-out"
                                style={{
                                  height: `${dragReorder.cardHeight}px`,
                                  transform: `translate3d(0, ${dragReorder.slotOffsetTop}px, 0)`,
                                }}
                              >
                                <span className="text-[11px] font-semibold text-emerald-700/80 dark:text-emerald-300/85">
                                  {lang === 'bn' ? 'এখানে বসবে' : 'Drop here'}
                                </span>
                              </div>
                            )}

                            {profile.mfsAccounts.map((mfs, idx) => {
                              const preset = getMfsPresetMeta(mfs.provider);
                              const presetLogo = getMfsLogoUrl(mfs.provider);
                              const logoUrl = mfs.provider === 'other' ? (mfs.customLogoUrl || null) : presetLogo;
                              const label = preset ? preset.name : (mfs.customName || 'Mobile Banking');
                              const isDraggingList = dragReorder?.kind === 'mfs';
                              const isDragged = isDraggingList && dragReorder.id === mfs.id;
                              let shiftY = 0;
                              if (isDraggingList && !isDragged) {
                                if (dragReorder.sourceIndex < idx && idx <= dragReorder.targetIndex) {
                                  shiftY = -dragReorder.stepHeight;
                                } else if (dragReorder.targetIndex <= idx && idx < dragReorder.sourceIndex) {
                                  shiftY = dragReorder.stepHeight;
                                }
                              }

                              return (
                                <div
                                  key={mfs.id}
                                  ref={(el) => {
                                    if (el) mfsCardRefs.current.set(mfs.id, el);
                                    else mfsCardRefs.current.delete(mfs.id);
                                  }}
                                  onPointerDown={(e) => startCardHoldDrag(e, 'mfs', mfs.id, idx)}
                                  style={
                                    isDragged
                                      ? {
                                          transform: `translate3d(0, ${dragReorder.deltaY}px, 0) scale(1.02)`,
                                          touchAction: 'none',
                                        }
                                      : isDraggingList
                                      ? {
                                          transform: `translate3d(0, ${shiftY}px, 0)`,
                                          transition: 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)',
                                        }
                                      : profile.mfsAccounts.length > 1
                                      ? { touchAction: 'pan-y' }
                                      : undefined
                                  }
                                  className={`surface-subcard border rounded-2xl p-3 flex items-center justify-between gap-2.5 select-none ${
                                    isDragged
                                      ? 'relative z-30 shadow-xl ring-2 ring-emerald-500/45 border-emerald-500/50 cursor-grabbing pointer-events-none'
                                      : profile.mfsAccounts.length > 1
                                      ? 'relative z-10 cursor-grab'
                                      : 'relative z-10'
                                  }`}
                                >
                                  <div className="flex items-center gap-3 min-w-0 flex-1">
                                    <div className="w-10 h-10 aspect-square flex items-center justify-center shrink-0">
                                      {logoUrl ? (
                                        <img
                                          src={logoUrl}
                                          alt={label}
                                          loading="eager"
                                          decoding="sync"
                                          className="max-w-full max-h-full w-auto h-auto object-contain block"
                                          draggable={false}
                                        />
                                      ) : (
                                        <SmartphoneNfc className="w-5 h-5 text-slate-700 dark:text-slate-200 stroke-[1.5]" />
                                      )}
                                    </div>
                                    <div className="min-w-0">
                                      <div className="text-xs font-bold text-slate-950 dark:text-white truncate">{label}</div>
                                      <div className="font-mono text-xs font-medium text-slate-600 dark:text-slate-300 truncate">{mfs.number}</div>
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-1 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => openEditMfs(mfs)}
                                      className="p-2 rounded-xl hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.08] text-slate-500 hover:text-slate-950 dark:hover:text-white cursor-pointer"
                                      title="Edit"
                                    >
                                      <Pencil className="w-3.5 h-3.5 stroke-[1.5]" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        triggerHaptic('tick');
                                        setPendingDelete({ kind: 'mfs', id: mfs.id, label: `${label} (${mfs.number})` });
                                      }}
                                      className="p-2 rounded-xl hover:bg-rose-500/10 text-slate-400 hover:text-rose-500 cursor-pointer"
                                      title="Delete"
                                    >
                                      <Trash2 className="w-3.5 h-3.5 stroke-[1.5]" />
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {/* Add / Edit MFS Form */}
                        {showMfsForm && (
                          <form onSubmit={handleSaveMfs} className="surface-subcard border rounded-2xl p-4 space-y-3.5">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-bold text-slate-950 dark:text-white">
                                {editingMfsId
                                  ? lang === 'bn'
                                    ? 'নম্বর আপডেট করুন'
                                    : 'Edit Account'
                                  : lang === 'bn'
                                  ? 'নতুন মোবাইল ব্যাংকিং অ্যাকাউন্ট'
                                  : 'Add Mobile Banking Account'}
                              </span>
                              <button
                                type="button"
                                onClick={resetMfsForm}
                                className="text-xs font-semibold text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                              >
                                {lang === 'bn' ? 'বাতিল' : 'Cancel'}
                              </button>
                            </div>

                            {/* Preset MFS Selector (bKash, Nagad, Rocket, Upay, mCash, gpay) + Other */}
                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                              {MFS_PRESETS.map((preset) => {
                                const isSel = mfsProvider === preset.id;
                                const logoUrl = getMfsLogoUrl(preset.id);
                                return (
                                  <button
                                    key={preset.id}
                                    type="button"
                                    onClick={() => {
                                      triggerHaptic('tick');
                                      setMfsProvider(preset.id);
                                      setMfsCustomLogoUrl(null);
                                      setMfsNumber((prev) => cleanMfsNumberInput(prev, preset.id));
                                    }}
                                    className={`h-[46px] px-2.5 rounded-2xl border-2 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer touch-press ${
                                      isSel
                                        ? 'bg-slate-950 text-white dark:bg-white dark:text-slate-950 border-slate-950 dark:border-white shadow-xs'
                                        : 'bg-white/60 dark:bg-white/[0.04] border-slate-900/[0.08] dark:border-white/[0.08] text-slate-900 dark:text-white hover:bg-white/90 dark:hover:bg-white/[0.08]'
                                    }`}
                                  >
                                    <div className="flex items-center gap-2 min-w-0">
                                      <div className="w-7 h-7 aspect-square rounded-lg bg-white p-1 flex items-center justify-center shrink-0 border border-slate-200/70">
                                        {logoUrl && (
                                          <img
                                            src={logoUrl}
                                            alt={preset.name}
                                            loading="eager"
                                            decoding="sync"
                                            className="max-w-full max-h-full w-auto h-auto object-contain block"
                                            draggable={false}
                                          />
                                        )}
                                      </div>
                                      <span className="text-xs font-bold truncate">{preset.name}</span>
                                    </div>
                                    {isSel && <Check className="w-3.5 h-3.5 stroke-[1.75] shrink-0" />}
                                  </button>
                                );
                              })}

                              <button
                                type="button"
                                onClick={() => {
                                  triggerHaptic('tick');
                                  setMfsProvider('other');
                                }}
                                className={`col-span-2 sm:col-span-3 h-[46px] px-3 rounded-2xl border-2 flex items-center justify-between gap-2 transition-colors cursor-pointer touch-press ${
                                  mfsProvider === 'other'
                                    ? 'bg-slate-950 text-white dark:bg-white dark:text-slate-950 border-slate-950 dark:border-white shadow-xs'
                                    : 'bg-white/60 dark:bg-white/[0.04] border-dashed border-slate-400/50 dark:border-white/20 text-slate-900 dark:text-white hover:bg-white/90 dark:hover:bg-white/[0.08]'
                                }`}
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <div className="w-6 h-6 aspect-square flex items-center justify-center shrink-0">
                                    {mfsCustomLogoUrl ? (
                                      <img
                                        src={mfsCustomLogoUrl}
                                        alt="Custom logo"
                                        className="max-w-full max-h-full w-auto h-auto object-contain block"
                                        draggable={false}
                                      />
                                    ) : (
                                      <SmartphoneNfc className="w-4 h-4 stroke-[1.5]" />
                                    )}
                                  </div>
                                  <span className="text-xs font-bold truncate">
                                    {lang === 'bn' ? 'অন্যান্য সেবা' : 'Other Service'}
                                  </span>
                                </div>
                                {mfsProvider === 'other' && <Check className="w-3.5 h-3.5 stroke-[1.75] shrink-0" />}
                              </button>
                            </div>

                            {/* Other Custom MFS Name & Custom Logo Upload ONLY (no icon picker) */}
                            {mfsProvider === 'other' && (
                              <div className="space-y-3 pt-1">
                                <div className="space-y-1">
                                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 block">
                                    {lang === 'bn' ? 'সেবার নাম *' : 'Service Name *'}
                                  </label>
                                  <input
                                    type="text"
                                    value={mfsCustomName}
                                    onChange={(e) => setMfsCustomName(e.target.value)}
                                    placeholder={lang === 'bn' ? 'সেবার নাম লিখুন' : 'Enter service name'}
                                    className="w-full px-3.5 py-2.5 rounded-2xl bg-white/75 dark:bg-white/[0.05] border border-slate-900/[0.1] dark:border-white/[0.1] text-sm font-semibold text-slate-950 dark:text-white outline-none"
                                    required
                                  />
                                </div>

                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-2 min-w-0">
                                    {mfsCustomLogoUrl && (
                                      <div className="w-8 h-8 aspect-square flex items-center justify-center shrink-0">
                                        <img
                                          src={mfsCustomLogoUrl}
                                          alt="Custom logo preview"
                                          className="max-w-full max-h-full w-auto h-auto object-contain block"
                                          draggable={false}
                                        />
                                      </div>
                                    )}
                                    <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 truncate">
                                      {mfsCustomLogoUrl
                                        ? (lang === 'bn' ? 'কাস্টম লোগো যুক্ত আছে' : 'Custom logo uploaded')
                                        : (lang === 'bn' ? 'লোগো আপলোড (ঐচ্ছিক)' : 'Custom Logo (Optional)')}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    {mfsCustomLogoUrl && (
                                      <button
                                        type="button"
                                        onClick={() => setMfsCustomLogoUrl(null)}
                                        className="text-[11px] font-semibold text-rose-500 cursor-pointer"
                                      >
                                        {lang === 'bn' ? 'সরান' : 'Remove'}
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => mfsLogoInputRef.current?.click()}
                                      className="px-2.5 py-1 rounded-full bg-white/80 dark:bg-white/[0.08] border border-slate-900/[0.08] dark:border-white/[0.1] text-[11px] font-bold text-slate-800 dark:text-white flex items-center gap-1 cursor-pointer"
                                    >
                                      <ImagePlus className="w-3 h-3 stroke-[1.5]" />
                                      <span>{lang === 'bn' ? 'লোগো আপলোড' : 'Upload Logo'}</span>
                                    </button>
                                  </div>
                                </div>
                              </div>
                            )}

                            <input
                              ref={mfsLogoInputRef}
                              type="file"
                              accept="image/*"
                              onChange={(e) => handleLogoUpload(e, (url) => setMfsCustomLogoUrl(url))}
                              className="hidden"
                            />

                            {/* Rocket 12-Digit Input Reminder */}
                            {mfsProvider === 'rocket' && (
                              <div className="p-2.5 rounded-2xl bg-purple-500/10 border border-purple-500/25 text-[11px] text-purple-800 dark:text-purple-200 leading-relaxed">
                                {lang === 'bn'
                                  ? 'রকেট অ্যাকাউন্টের জন্য ১২ ডিজিটের নম্বর দিন (১১ ডিজিটের মোবাইল নম্বর + শেষে অতিরিক্ত ১টি রকেট ডিজিট)।'
                                  : 'Please enter the full 12-digit Rocket number (your 11-digit mobile number plus the 1 extra Rocket digit).'}
                              </div>
                            )}

                            {/* Phone Number + Contact Picker */}
                            <div className="space-y-1">
                              <div className="flex items-center justify-between">
                                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                                  {lang === 'bn' ? 'অ্যাকাউন্ট / মোবাইল নম্বর *' : 'Account / Mobile Number *'}
                                </label>
                                {mfsProvider !== 'other' && (
                                  <span
                                    className={`font-mono text-[10.5px] font-medium ${
                                      digitLen === (mfsProvider === 'rocket' ? 12 : 11)
                                        ? 'text-emerald-600 dark:text-emerald-400'
                                        : 'text-slate-400'
                                    }`}
                                  >
                                    {digitLen}/{mfsProvider === 'rocket' ? 12 : 11}
                                  </span>
                                )}
                              </div>
                              <div className="flex gap-2">
                                <input
                                  type="tel"
                                  value={mfsNumber}
                                  onChange={(e) => setMfsNumber(cleanMfsNumberInput(e.target.value, mfsProvider))}
                                  placeholder={lang === 'bn' ? 'মোবাইল নম্বর লিখুন' : 'Enter mobile number'}
                                  maxLength={mfsProvider === 'rocket' ? 12 : undefined}
                                  className="flex-1 min-w-0 px-3.5 py-2.5 bg-white/75 dark:bg-white/[0.05] border border-slate-900/[0.1] dark:border-white/[0.1] rounded-2xl text-sm font-mono font-medium text-slate-950 dark:text-white outline-none"
                                  required
                                />
                                <button
                                  type="button"
                                  onClick={handlePickMfsContact}
                                  className="px-3.5 bg-white/60 hover:bg-white/90 dark:bg-white/[0.06] dark:hover:bg-white/[0.12] text-slate-900 dark:text-white border-2 border-slate-900/[0.1] dark:border-white/[0.1] rounded-2xl flex items-center justify-center gap-1.5 cursor-pointer transition-colors shrink-0 font-semibold text-xs"
                                  title={lang === 'bn' ? 'কন্টাক্ট নির্বাচন করুন' : 'Pick Contact'}
                                >
                                  <BookUser className="w-3.5 h-3.5 text-slate-700 dark:text-slate-300 stroke-[1.25]" />
                                  <span className="hidden sm:inline">{lang === 'bn' ? 'কন্টাক্ট' : 'Contacts'}</span>
                                </button>
                              </div>
                            </div>

                            <button
                              type="submit"
                              disabled={isSavingMfs}
                              className="w-full py-2.5 rounded-2xl bg-slate-950 text-white dark:bg-white dark:text-slate-950 text-xs font-bold cursor-pointer touch-press disabled:opacity-65 flex items-center justify-center gap-1.5"
                            >
                              {isSavingMfs ? (
                                <>
                                  <RefreshCw className="w-3.5 h-3.5 animate-spin stroke-[1.75]" />
                                  <span>{lang === 'bn' ? 'সংরক্ষণ হচ্ছে...' : 'Saving...'}</span>
                                </>
                              ) : editingMfsId ? (
                                lang === 'bn' ? 'পরিবর্তন সংরক্ষণ করুন' : 'Save Changes'
                              ) : (
                                lang === 'bn' ? 'অ্যাকাউন্ট যোগ করুন' : 'Save Account'
                              )}
                            </button>
                          </form>
                        )}
                      </div>

                      {/* ---------- BANK SECTION ---------- */}
                      <div className="space-y-3 pt-2 border-t border-slate-900/[0.07] dark:border-white/[0.07]">
                        <div className="flex items-center justify-between gap-2 px-1">
                          <div>
                            <h4 className="font-display text-sm font-bold text-slate-950 dark:text-white">
                              {lang === 'bn' ? 'ব্যাংক অ্যাকাউন্ট' : 'Bank Accounts'}
                            </h4>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              {lang === 'bn' ? 'ব্যাংক অ্যাকাউন্টের তথ্য যুক্ত করুন' : 'Add your bank account details'}
                            </p>
                          </div>
                          {!showBankForm && (
                            <button
                              type="button"
                              onClick={() => {
                                triggerHaptic('single');
                                resetMfsForm();
                                resetBankForm();
                                setShowBankForm(true);
                              }}
                              className="px-3 py-1.5 rounded-full bg-slate-950 text-white dark:bg-white dark:text-slate-950 text-xs font-bold flex items-center gap-1 cursor-pointer touch-press shrink-0"
                            >
                              <Plus className="w-3.5 h-3.5 stroke-[1.75]" />
                              <span>{lang === 'bn' ? 'ব্যাংক যোগ করুন' : 'Add Bank'}</span>
                            </button>
                          )}
                        </div>

                        {/* Saved Bank List (Press & Hold to Reorder) */}
                        {profile.bankAccounts.length > 0 && (
                          <div ref={bankListRef} className="relative space-y-2">
                            {dragReorder?.kind === 'bank' && (
                              <div
                                aria-hidden="true"
                                className="pointer-events-none absolute left-0 right-0 top-0 rounded-2xl border-2 border-dashed border-emerald-500/60 dark:border-emerald-400/60 bg-emerald-500/[0.06] dark:bg-emerald-400/[0.08] flex items-center justify-center transition-transform duration-150 ease-out"
                                style={{
                                  height: `${dragReorder.cardHeight}px`,
                                  transform: `translate3d(0, ${dragReorder.slotOffsetTop}px, 0)`,
                                }}
                              >
                                <span className="text-[11px] font-semibold text-emerald-700/80 dark:text-emerald-300/85">
                                  {lang === 'bn' ? 'এখানে বসবে' : 'Drop here'}
                                </span>
                              </div>
                            )}

                            {profile.bankAccounts.map((bank, idx) => {
                              const bankLogo = bank.logoUrl || getBankLogoUrl(bank.bankId, bank.bankName);
                              const isDraggingList = dragReorder?.kind === 'bank';
                              const isDragged = isDraggingList && dragReorder.id === bank.id;
                              let shiftY = 0;
                              if (isDraggingList && !isDragged) {
                                if (dragReorder.sourceIndex < idx && idx <= dragReorder.targetIndex) {
                                  shiftY = -dragReorder.stepHeight;
                                } else if (dragReorder.targetIndex <= idx && idx < dragReorder.sourceIndex) {
                                  shiftY = dragReorder.stepHeight;
                                }
                              }

                              return (
                                <div
                                  key={bank.id}
                                  ref={(el) => {
                                    if (el) bankCardRefs.current.set(bank.id, el);
                                    else bankCardRefs.current.delete(bank.id);
                                  }}
                                  onPointerDown={(e) => startCardHoldDrag(e, 'bank', bank.id, idx)}
                                  style={
                                    isDragged
                                      ? {
                                          transform: `translate3d(0, ${dragReorder.deltaY}px, 0) scale(1.02)`,
                                          touchAction: 'none',
                                        }
                                      : isDraggingList
                                      ? {
                                          transform: `translate3d(0, ${shiftY}px, 0)`,
                                          transition: 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)',
                                        }
                                      : profile.bankAccounts.length > 1
                                      ? { touchAction: 'pan-y' }
                                      : undefined
                                  }
                                  className={`surface-subcard border rounded-2xl p-3.5 flex items-center justify-between gap-2.5 select-none ${
                                    isDragged
                                      ? 'relative z-30 shadow-xl ring-2 ring-emerald-500/45 border-emerald-500/50 cursor-grabbing pointer-events-none'
                                      : profile.bankAccounts.length > 1
                                      ? 'relative z-10 cursor-grab'
                                      : 'relative z-10'
                                  }`}
                                >
                                  <div className="flex items-center gap-3 min-w-0 flex-1">
                                    <div className="w-10 h-10 aspect-square flex items-center justify-center shrink-0">
                                      {bankLogo ? (
                                        <img
                                          src={bankLogo}
                                          alt={bank.bankName}
                                          loading="eager"
                                          decoding="sync"
                                          className="max-w-full max-h-full w-auto h-auto object-contain block"
                                          draggable={false}
                                        />
                                      ) : (
                                        <Landmark className="w-5 h-5 text-slate-700 dark:text-slate-200 stroke-[1.5]" />
                                      )}
                                    </div>
                                    <div className="min-w-0">
                                      <div className="text-xs font-bold text-slate-950 dark:text-white truncate">{bank.bankName}</div>
                                      <div className="text-[11px] text-slate-600 dark:text-slate-300 truncate">{bank.accountName}</div>
                                      <div className="font-mono text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">{bank.accountNumber}</div>
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-1 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => openEditBank(bank)}
                                      className="p-2 rounded-xl hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.08] text-slate-500 hover:text-slate-950 dark:hover:text-white cursor-pointer"
                                      title="Edit"
                                    >
                                      <Pencil className="w-3.5 h-3.5 stroke-[1.5]" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        triggerHaptic('tick');
                                        setPendingDelete({ kind: 'bank', id: bank.id, label: `${bank.bankName} (${bank.accountNumber})` });
                                      }}
                                      className="p-2 rounded-xl hover:bg-rose-500/10 text-slate-400 hover:text-rose-500 cursor-pointer"
                                      title="Delete"
                                    >
                                      <Trash2 className="w-3.5 h-3.5 stroke-[1.5]" />
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {/* Add / Edit Bank Form */}
                        {showBankForm && (
                          <form onSubmit={handleSaveBank} className="surface-subcard border rounded-2xl p-4 space-y-3.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-slate-950 dark:text-white">
                                {editingBankId
                                  ? lang === 'bn'
                                    ? 'ব্যাংক তথ্য আপডেট করুন'
                                    : 'Edit Bank Account'
                                  : lang === 'bn'
                                  ? 'নতুন ব্যাংক অ্যাকাউন্ট'
                                  : 'Add Bank Account'}
                              </span>
                              <button
                                type="button"
                                onClick={resetBankForm}
                                className="text-xs font-semibold text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                              >
                                {lang === 'bn' ? 'বাতিল' : 'Cancel'}
                              </button>
                            </div>

                            {/* Auto-Fill from Bank Text (No text preview, ClipboardPenLine icon) */}
                            <div
                              className={`rounded-2xl border px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 transition-colors duration-300 ${
                                autoFillCue
                                  ? 'bg-emerald-500/[0.08] border-emerald-500/45 dark:bg-emerald-500/[0.12] dark:border-emerald-400/45'
                                  : 'bg-slate-900/[0.035] dark:bg-white/[0.04] border-slate-900/[0.08] dark:border-white/[0.08]'
                              }`}
                            >
                              <span
                                className={`text-xs font-bold transition-colors duration-300 ${
                                  autoFillCue
                                    ? 'text-emerald-700 dark:text-emerald-300'
                                    : 'text-slate-900 dark:text-white'
                                }`}
                              >
                                {lang === 'bn' ? 'টেক্সট থেকে অটো-ফিল' : 'Auto-Fill from Bank Text'}
                              </span>
                              <button
                                type="button"
                                onClick={handlePasteBankFromClipboard}
                                className={`px-3 py-1.5 rounded-full border text-xs font-bold flex items-center gap-1.5 cursor-pointer touch-press transition-colors duration-300 ${
                                  autoFillCue
                                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                                    : 'bg-white/80 dark:bg-white/[0.08] border-slate-900/[0.08] dark:border-white/[0.1] text-slate-800 dark:text-white'
                                }`}
                              >
                                {autoFillCue ? (
                                  <>
                                    <Check className="w-3.5 h-3.5 stroke-[1.75] text-emerald-600 dark:text-emerald-400" />
                                    <span>{lang === 'bn' ? 'পূরণ হয়েছে' : 'Filled'}</span>
                                  </>
                                ) : (
                                  <>
                                    <ClipboardPenLine className="w-3.5 h-3.5 stroke-[1.5]" />
                                    <span>{lang === 'bn' ? 'পেস্ট' : 'Paste'}</span>
                                  </>
                                )}
                              </button>
                            </div>

                            {/* Bank Name Picker (Mandatory) */}
                            <div className="space-y-1">
                              <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 block">
                                {lang === 'bn' ? 'ব্যাংকের নাম *' : 'Bank Name *'}
                              </label>
                              <NativeBankPicker
                                bankId={bankId}
                                bankName={bankName}
                                onChange={(id, name) => {
                                  setBankId(id);
                                  setBankName(name);
                                  if (id !== 'custom') setBankLogoUrl(null);
                                }}
                                lang={lang}
                                title={lang === 'bn' ? 'ব্যাংক নির্বাচন করুন' : 'Select Bank'}
                                placeholder={lang === 'bn' ? 'ব্যাংক নির্বাচন করুন' : 'Select bank...'}
                              />
                            </div>

                            {/* Custom Bank Name & Bank Logo ONLY for "Other Bank" */}
                            {bankId === 'custom' && (
                              <>
                                <div className="space-y-1">
                                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 block">
                                    {lang === 'bn' ? 'অন্যান্য ব্যাংকের নাম *' : 'Bank Name (Other) *'}
                                  </label>
                                  <input
                                    type="text"
                                    value={bankName}
                                    onChange={(e) => setBankName(e.target.value)}
                                    placeholder={lang === 'bn' ? 'ব্যাংকের পুরো নাম লিখুন' : 'Enter bank name'}
                                    className={`w-full px-3.5 py-2.5 bg-white/75 dark:bg-white/[0.05] border rounded-2xl text-sm font-bold text-slate-950 dark:text-white outline-none transition-all duration-300 ${
                                      autoFillCue && bankName
                                        ? 'border-emerald-500/50 ring-2 ring-emerald-500/15'
                                        : 'border-slate-900/[0.1] dark:border-white/[0.1]'
                                    }`}
                                    required
                                  />
                                </div>

                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex items-center gap-2 min-w-0">
                                    {bankLogoUrl && (
                                      <div className="w-7 h-7 aspect-square flex items-center justify-center shrink-0">
                                        <img
                                          src={bankLogoUrl}
                                          alt="Bank logo"
                                          className="max-w-full max-h-full w-auto h-auto object-contain block"
                                          draggable={false}
                                        />
                                      </div>
                                    )}
                                    <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 truncate">
                                      {bankLogoUrl
                                        ? (lang === 'bn' ? 'ব্যাংক লোগো যুক্ত আছে' : 'Bank logo uploaded')
                                        : (lang === 'bn' ? 'ব্যাংক লোগো (ঐচ্ছিক)' : 'Bank Logo (Optional)')}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    {bankLogoUrl && (
                                      <button
                                        type="button"
                                        onClick={() => setBankLogoUrl(null)}
                                        className="text-[11px] font-semibold text-rose-500 cursor-pointer"
                                      >
                                        {lang === 'bn' ? 'সরান' : 'Remove'}
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => bankLogoInputRef.current?.click()}
                                      className="px-2.5 py-1 rounded-full bg-white/75 dark:bg-white/[0.06] border border-slate-900/[0.08] dark:border-white/[0.1] text-[11px] font-bold text-slate-800 dark:text-white flex items-center gap-1 cursor-pointer"
                                    >
                                      <ImagePlus className="w-3 h-3 stroke-[1.5]" />
                                      <span>{lang === 'bn' ? 'লোগো আপলোড' : 'Upload Logo'}</span>
                                    </button>
                                  </div>
                                </div>
                                <input
                                  ref={bankLogoInputRef}
                                  type="file"
                                  accept="image/*"
                                  onChange={(e) => handleLogoUpload(e, (url) => setBankLogoUrl(url))}
                                  className="hidden"
                                />
                              </>
                            )}

                            {/* Account Name (Mandatory) */}
                            <div className="space-y-1">
                              <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 block">
                                {lang === 'bn' ? 'অ্যাকাউন্টের নাম *' : 'Account Name *'}
                              </label>
                              <input
                                type="text"
                                value={accountName}
                                onChange={(e) => setAccountName(e.target.value)}
                                placeholder={lang === 'bn' ? 'অ্যাকাউন্টধারীর নাম লিখুন' : 'Account holder name'}
                                className={`w-full px-3.5 py-2.5 bg-white/75 dark:bg-white/[0.05] border rounded-2xl text-sm font-bold text-slate-950 dark:text-white outline-none transition-all duration-300 ${
                                  autoFillCue && accountName
                                    ? 'border-emerald-500/50 ring-2 ring-emerald-500/15'
                                    : 'border-slate-900/[0.1] dark:border-white/[0.1]'
                                }`}
                                required
                              />
                            </div>

                            {/* Account Number (Mandatory) */}
                            <div className="space-y-1">
                              <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 block">
                                {lang === 'bn' ? 'অ্যাকাউন্ট নম্বর *' : 'Account Number *'}
                              </label>
                              <input
                                type="text"
                                value={accountNumber}
                                onChange={(e) => setAccountNumber(e.target.value)}
                                placeholder={lang === 'bn' ? 'অ্যাকাউন্ট নম্বর লিখুন' : 'Enter account number'}
                                className={`w-full px-3.5 py-2.5 bg-white/75 dark:bg-white/[0.05] border rounded-2xl text-sm font-mono font-medium text-slate-950 dark:text-white outline-none transition-all duration-300 ${
                                  autoFillCue && accountNumber
                                    ? 'border-emerald-500/50 ring-2 ring-emerald-500/15'
                                    : 'border-slate-900/[0.1] dark:border-white/[0.1]'
                                }`}
                                required
                              />
                            </div>

                            {/* Optional Branch & Routing (Same uniform text-sm font size) */}
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                              <div className="space-y-1">
                                <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 block">
                                  {lang === 'bn' ? 'শাখার নাম (ঐচ্ছিক)' : 'Branch Name (Optional)'}
                                </label>
                                <input
                                  type="text"
                                  value={branchName}
                                  onChange={(e) => setBranchName(e.target.value)}
                                  placeholder={lang === 'bn' ? 'শাখার নাম লিখুন' : 'Branch name'}
                                  className={`w-full px-3.5 py-2.5 bg-white/75 dark:bg-white/[0.05] border rounded-2xl text-sm font-medium text-slate-950 dark:text-white outline-none transition-all duration-300 ${
                                    autoFillCue && branchName
                                      ? 'border-emerald-500/50 ring-2 ring-emerald-500/15'
                                      : 'border-slate-900/[0.08] dark:border-white/[0.08]'
                                  }`}
                                />
                              </div>
                              <div className="space-y-1">
                                <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 block">
                                  {lang === 'bn' ? 'রাউটিং নম্বর (ঐচ্ছিক)' : 'Routing Number (Optional)'}
                                </label>
                                <input
                                  type="text"
                                  value={routingNumber}
                                  onChange={(e) => setRoutingNumber(e.target.value)}
                                  placeholder={lang === 'bn' ? 'রাউটিং নম্বর লিখুন' : 'Enter routing number'}
                                  className={`w-full px-3.5 py-2.5 bg-white/75 dark:bg-white/[0.05] border rounded-2xl text-sm font-mono font-medium text-slate-950 dark:text-white outline-none transition-all duration-300 ${
                                    autoFillCue && routingNumber
                                      ? 'border-emerald-500/50 ring-2 ring-emerald-500/15'
                                      : 'border-slate-900/[0.08] dark:border-white/[0.08]'
                                  }`}
                                />
                              </div>
                            </div>

                            <button
                              type="submit"
                              disabled={isSavingBank}
                              className="w-full py-2.5 rounded-2xl bg-slate-950 text-white dark:bg-white dark:text-slate-950 text-xs font-bold cursor-pointer touch-press disabled:opacity-65 flex items-center justify-center gap-1.5"
                            >
                              {isSavingBank ? (
                                <>
                                  <RefreshCw className="w-3.5 h-3.5 animate-spin stroke-[1.75]" />
                                  <span>{lang === 'bn' ? 'সংরক্ষণ হচ্ছে...' : 'Saving...'}</span>
                                </>
                              ) : editingBankId ? (
                                lang === 'bn' ? 'পরিবর্তন সংরক্ষণ করুন' : 'Save Changes'
                              ) : (
                                lang === 'bn' ? 'ব্যাংক অ্যাকাউন্ট যোগ করুন' : 'Save Bank Account'
                              )}
                            </button>
                          </form>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Always-Visible Bottom Section: Scan QR + Enter QR ID */}
                <div className="px-4 sm:px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-4 border-t border-slate-900/[0.06] dark:border-white/[0.06] bg-white/40 dark:bg-white/[0.02] shrink-0">
                  <div className="grid grid-cols-2 items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('single');
                        onOpenScanner();
                      }}
                      className="min-h-[40px] py-2.5 px-3 rounded-2xl bg-slate-950 text-white dark:bg-white dark:text-slate-950 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer touch-press shadow-xs"
                    >
                      <ScanLine className="w-3.5 h-3.5 stroke-[1.6]" />
                      <span>{lang === 'bn' ? 'QR স্ক্যান' : 'Scan QR'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('single');
                        setEnteredQrId('');
                        setShowEnterQrIdModal(true);
                      }}
                      className="min-h-[44px] py-3 px-3 rounded-2xl surface-subcard border hover:bg-slate-900/[0.05] dark:hover:bg-white/[0.08] text-slate-800 dark:text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer touch-press transition-colors"
                    >
                      <AtSign className="w-3.5 h-3.5 stroke-[1.6]" />
                      <span>{lang === 'bn' ? 'QR আইডি দিন' : 'Enter QR ID'}</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
      </ModalPortal>

      {/* Enter QR ID Popup Modal */}
      <ModalPortal lockScroll={false}>
        <AnimatePresence>
          {showEnterQrIdModal && (
            <div className="payment-details-surface fixed inset-0 z-[162] flex items-end sm:items-center justify-center p-0 sm:p-4 no-select overflow-hidden">
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="absolute inset-0 bg-slate-950/60 dark:bg-black/75 [backdrop-filter:blur(12px)]"
                onClick={() => setShowEnterQrIdModal(false)}
              />
              <motion.div
                initial={{ opacity: 0, y: 20, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 16, scale: 0.98 }}
                onClick={(e) => e.stopPropagation()}
                className="glass-modal w-full sm:max-w-sm rounded-t-[2rem] sm:rounded-3xl border p-5 sm:p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:pb-6 relative z-10 space-y-4 shadow-2xl"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-2xl bg-slate-950 text-white dark:bg-white dark:text-slate-950 flex items-center justify-center shrink-0">
                      <AtSign className="w-4 h-4 stroke-[1.6]" />
                    </div>
                    <div>
                      <h4 className="font-display text-base font-bold text-slate-950 dark:text-white">
                        {lang === 'bn' ? 'QR আইডি দিন' : 'Enter QR ID'}
                      </h4>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {lang === 'bn' ? 'পেমেন্ট তথ্য দেখতে আইডি লিখুন' : 'View someone’s payment details'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowEnterQrIdModal(false)}
                    className="w-8 h-8 rounded-full bg-slate-900/[0.05] hover:bg-slate-900/[0.1] dark:bg-white/[0.06] dark:hover:bg-white/[0.12] text-slate-700 dark:text-white flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-4 h-4 stroke-[1.35]" />
                  </button>
                </div>

                <form onSubmit={handleOpenByQrId} className="space-y-3">
                  <input
                    type="text"
                    value={enteredQrId}
                    onChange={(e) => setEnteredQrId(e.target.value)}
                    placeholder="CT-XXXX-XXXX"
                    autoFocus
                    className="w-full px-4 py-3 rounded-2xl bg-white/80 dark:bg-white/[0.06] border border-slate-900/[0.1] dark:border-white/[0.1] text-sm font-mono font-medium text-slate-950 dark:text-white outline-none uppercase"
                  />
                  <div className="flex gap-2.5">
                    <button
                      type="button"
                      onClick={() => setShowEnterQrIdModal(false)}
                      className="flex-1 py-2.5 rounded-full surface-subcard border text-xs font-bold text-slate-800 dark:text-white cursor-pointer touch-press"
                    >
                      {lang === 'bn' ? 'বাতিল' : 'Cancel'}
                    </button>
                    <button
                      type="submit"
                      disabled={!enteredQrId.trim() || resolvingQrId}
                      className="flex-1 py-2.5 rounded-full bg-slate-950 text-white dark:bg-white dark:text-slate-950 text-xs font-bold disabled:opacity-40 cursor-pointer touch-press"
                    >
                      {resolvingQrId
                        ? (lang === 'bn' ? 'খোঁজা হচ্ছে...' : 'Opening...')
                        : (lang === 'bn' ? 'খুলুন' : 'Open')}
                    </button>
                  </div>
                </form>
              </motion.div>
            </div>
          )}
        </AnimatePresence>
      </ModalPortal>

      {/* Delete Account Confirmation Modal */}
      <ModalPortal lockScroll={false}>
        <AnimatePresence>
          {pendingDelete && (
            <div className="fixed inset-0 z-[165] flex items-end sm:items-center justify-center p-0 sm:p-4 no-select overflow-hidden">
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="absolute inset-0 bg-slate-950/60 dark:bg-black/75 [backdrop-filter:blur(12px)]"
                onClick={() => setPendingDelete(null)}
              />
              <motion.div
                initial={{ opacity: 0, y: 20, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 16, scale: 0.98 }}
                onClick={(e) => e.stopPropagation()}
                className="glass-modal w-full sm:max-w-sm rounded-t-[2rem] sm:rounded-3xl border p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:pb-6 relative z-10 text-center space-y-4 shadow-2xl"
              >
                <div className="w-11 h-11 rounded-2xl bg-rose-500/12 text-rose-500 flex items-center justify-center mx-auto">
                  <AlertTriangle className="w-5 h-5 stroke-[1.6]" />
                </div>
                <div className="space-y-1">
                  <h4 className="font-display text-base font-bold text-slate-950 dark:text-white">
                    {lang === 'bn' ? 'অ্যাকাউন্ট মুছে ফেলবেন?' : 'Remove Account?'}
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 break-words">
                    {lang === 'bn'
                      ? `আপনি কি নিশ্চিতভাবে "${pendingDelete.label}" মুছে ফেলতে চান?`
                      : `Are you sure you want to remove "${pendingDelete.label}" from your payment details?`}
                  </p>
                </div>
                <div className="flex gap-2.5">
                  <button
                    type="button"
                    onClick={() => setPendingDelete(null)}
                    className="flex-1 py-2.5 rounded-full surface-subcard border text-xs font-bold text-slate-800 dark:text-white cursor-pointer touch-press"
                  >
                    {lang === 'bn' ? 'বাতিল' : 'Cancel'}
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmDelete}
                    className="flex-1 py-2.5 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer touch-press"
                  >
                    {lang === 'bn' ? 'মুছে ফেলুন' : 'Remove'}
                  </button>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>
      </ModalPortal>

      {pendingContactChoice && (
        <ContactNumberPickerModal
          isOpen={!!pendingContactChoice}
          contactName={pendingContactChoice.contactName}
          numbers={pendingContactChoice.numbers}
          onSelectNumber={(chosen) => {
            const cleanedNum = cleanMfsNumberInput(chosen, mfsProvider);
            setMfsNumber(cleanedNum);
            setPendingContactChoice(null);
            if (mfsProvider === 'rocket' && cleanedNum.length < 12) {
              toast.info(
                lang === 'bn'
                  ? 'রকেটের শেষ ১ ডিজিট যোগ করুন'
                  : 'Please add the remaining Rocket digit'
              );
            }
          }}
          onClose={() => setPendingContactChoice(null)}
          lang={lang}
        />
      )}
    </>
  );
}
