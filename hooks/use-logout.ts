"use client"

import { useCallback } from "react"
import { useRouter } from "next/navigation"
import { createClient } from "@/lib/supabase/client"
import { VIEW_AS_EXIT_PATH, viewAsFromToken } from "@/lib/view-as/claim"

export function useLogout() {
    const router = useRouter()

    const logout = useCallback(async () => {
        const supabase = createClient()
        // A global sign-out would log the student out of their own devices.
        const { data } = await supabase.auth.getSession()
        if (viewAsFromToken(data.session?.access_token)) {
            window.location.assign(VIEW_AS_EXIT_PATH)
            return
        }
        await supabase.auth.signOut()
        router.push("/auth/login")
        router.refresh()
    }, [router])

    return logout
}
