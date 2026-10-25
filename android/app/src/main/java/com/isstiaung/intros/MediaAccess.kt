package com.isstiaung.intros

import android.content.ComponentName
import android.content.Context
import android.media.session.MediaController
import android.media.session.MediaSessionManager
import android.provider.Settings
import android.service.notification.NotificationListenerService

/**
 * Notification access is what lets an app see and drive other apps' media
 * sessions. This service exists only so the host can grant it; it reads no
 * notifications.
 */
class MediaAccess : NotificationListenerService() {
    companion object {
        fun granted(context: Context): Boolean {
            val enabled = Settings.Secure.getString(context.contentResolver, "enabled_notification_listeners") ?: ""
            return enabled.contains(ComponentName(context, MediaAccess::class.java).flattenToString())
        }

        /** Every music player with a live session, most recently active first. */
        fun players(context: Context): List<MediaController> {
            if (!granted(context)) return emptyList()
            val sessions = context.getSystemService(MediaSessionManager::class.java)
            return sessions.getActiveSessions(ComponentName(context, MediaAccess::class.java))
        }
    }
}
