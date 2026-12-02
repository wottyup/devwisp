package com.sevencnup.devwisp

import android.graphics.Color
import android.widget.LinearLayout

/** Appearance shared by native command/file approvals; transports stay separate. */
internal class RequestCard(private val ui: NativeChatUi) : NativeChatUi by ui {
    fun create(tag: Any? = null): LinearLayout = LinearLayout(ui.context).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(12), dp(10), dp(12), dp(9))
        background = rounded(
            if (retroTheme) PANEL_INSET else if (lightTheme) Color.rgb(250, 245, 232) else Color.rgb(43, 37, 27),
            dp(12),
            if (retroTheme) BORDER else if (lightTheme) Color.rgb(224, 205, 163) else Color.rgb(98, 77, 44),
            dp(1),
        )
        this.tag = tag
    }
}
