'use client'

import { useRef, useTransition } from 'react'
import { toast } from 'sonner'
import { createEvent } from '@/app/[locale]/(main)/events/actions'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

const field =
  'flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

/** Native inputs: lighter than a JS date picker and better on phones. */
export function CreateEventForm({
  seasons = [],
}: {
  seasons?: Array<{ id: string; name: string }>
}) {
  const formRef = useRef<HTMLFormElement>(null)
  const [pending, startTransition] = useTransition()
  const today = new Date().toISOString().slice(0, 10)

  const submit = (formData: FormData) =>
    startTransition(async () => {
      const result = await createEvent(formData)
      if (result.success) {
        toast.success(result.message)
        formRef.current?.reset()
      } else toast.error(result.message)
    })

  return (
    <Card>
      <CardHeader>
        <CardTitle>Tạo sự kiện</CardTitle>
      </CardHeader>
      <CardContent>
        <form ref={formRef} action={submit} className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="ev-title">Tiêu đề</Label>
            <Input id="ev-title" name="title" placeholder="VD: Giao hữu với FC Bến Nghé" required />
          </div>
          <div className="space-y-2">
            <Label htmlFor="ev-type">Loại</Label>
            <select id="ev-type" name="type" defaultValue="training" className={field}>
              <option value="training">Tập luyện</option>
              <option value="match">Trận đấu</option>
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="ev-date">Ngày</Label>
            <Input id="ev-date" name="date" type="date" defaultValue={today} required />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-2">
              <Label htmlFor="ev-start">Bắt đầu</Label>
              <Input id="ev-start" name="startTime" type="time" defaultValue="18:00" required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="ev-end">Kết thúc</Label>
              <Input id="ev-end" name="endTime" type="time" defaultValue="20:00" required />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="ev-location">Địa điểm</Label>
            <Input id="ev-location" name="location" placeholder="Sân hoặc địa chỉ" required />
          </div>
          <div className="space-y-2">
            <Label htmlFor="ev-season">Mùa giải (tuỳ chọn)</Label>
            <select id="ev-season" name="seasonId" defaultValue="" className={field}>
              <option value="">Không thuộc mùa giải</option>
              {seasons.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="ev-fee">Phí trận mỗi người (VND, chỉ với trận đấu)</Label>
            <Input
              id="ev-fee"
              name="matchFee"
              inputMode="numeric"
              placeholder="VD: 100000"
              pattern="[0-9.,\s]*"
            />
          </div>
          <div className="flex items-end">
            <Button type="submit" disabled={pending} className="w-full md:w-auto">
              {pending ? 'Đang tạo...' : 'Tạo sự kiện'}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  )
}
