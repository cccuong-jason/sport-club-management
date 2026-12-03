'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { updateProfile } from '@/app/[locale]/(main)/profile/actions'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

export interface ProfileFormProps {
  user: {
    name: string
    email: string
    position: string | null
    phoneNumber: string | null
    dateOfBirth: string | null
    photoUrl: string | null
  }
}

export function ProfileForm({ user }: ProfileFormProps) {
  const [preview, setPreview] = useState<string | null>(user.photoUrl)
  const [pending, start] = useTransition()

  return (
    <Card>
      <CardHeader>
        <CardTitle>Thông tin cá nhân</CardTitle>
      </CardHeader>
      <CardContent>
        <form
          action={(fd) =>
            start(async () => {
              const r = await updateProfile(fd)
              if (r.success) toast.success(r.message)
              else toast.error(r.message)
            })
          }
          className="space-y-6"
        >
          <div className="flex items-center gap-4">
            <Avatar className="h-20 w-20">
              {preview && <AvatarImage src={preview} alt="" />}
              <AvatarFallback className="bg-pitch text-2xl text-pitch-foreground">
                {user.name.charAt(0).toUpperCase()}
              </AvatarFallback>
            </Avatar>
            <div className="space-y-1">
              <Label htmlFor="avatar">Ảnh đại diện</Label>
              <Input
                id="avatar"
                name="avatar"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) setPreview(URL.createObjectURL(f))
                }}
              />
              <p className="text-xs text-muted-foreground">JPEG, PNG hoặc WebP, tối đa 2 MB.</p>
            </div>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="pf-name">Họ và tên</Label>
              <Input id="pf-name" name="name" defaultValue={user.name} required />
            </div>
            <div className="space-y-1">
              <Label htmlFor="pf-email">Email (quản lý bởi tài khoản đăng nhập)</Label>
              <Input id="pf-email" value={user.email} disabled readOnly />
            </div>
            <div className="space-y-1">
              <Label htmlFor="pf-position">Vị trí</Label>
              <Input id="pf-position" name="position" defaultValue={user.position ?? ''} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="pf-phone">Số điện thoại (chỉ quản trị viên CLB thấy)</Label>
              <Input
                id="pf-phone"
                name="phoneNumber"
                type="tel"
                defaultValue={user.phoneNumber ?? ''}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="pf-dob">Ngày sinh</Label>
              <Input
                id="pf-dob"
                name="dateOfBirth"
                type="date"
                defaultValue={user.dateOfBirth ?? ''}
              />
            </div>
          </div>
          <Button type="submit" disabled={pending}>
            {pending ? 'Đang lưu...' : 'Lưu thay đổi'}
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}
