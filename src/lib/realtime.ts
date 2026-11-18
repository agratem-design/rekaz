import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { supabase } from './supabase'

// التحديث الفوري بين الأجهزة: أي تغيير في الجداول المنشورة (انظر ترحيل realtime_sync)
// يعيد تحميل البيانات المعروضة حالياً. التغييرات المتتابعة تُجمع في تحديث واحد.
// الأرصدة كلها Views محسوبة، فإعادة التحميل تكفي لتظهر الأرقام الجديدة.
export function useRealtimeSync(enabled: boolean) {
  const qc = useQueryClient()
  useEffect(() => {
    if (!enabled) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const refresh = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        // النماذج المفتوحة لا تتأثر: البيانات المكتوبة فيها محلية، وتُحدَّث القوائم والأرصدة فقط
        qc.invalidateQueries({ refetchType: 'active' })
      }, 400)
    }
    const channel = supabase
      .channel('rikaz-live')
      .on('postgres_changes', { event: '*', schema: 'public' }, refresh)
      .subscribe((status) => {
        // بعد انقطاع الاتصال وعودته قد تكون فاتت تغييرات: نحدّث مرة واحدة
        if (status === 'SUBSCRIBED') refresh()
      })
    return () => {
      clearTimeout(timer)
      supabase.removeChannel(channel)
    }
  }, [enabled, qc])
}
