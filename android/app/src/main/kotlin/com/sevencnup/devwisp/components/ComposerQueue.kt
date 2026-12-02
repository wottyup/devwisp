package com.sevencnup.devwisp

import android.graphics.Color
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.ImageView
import android.widget.LinearLayout
import org.json.JSONArray
import org.json.JSONObject

/** Queue display shared by engines; scheduling, editing and delivery stay in the owner. */
internal class ComposerQueue(private val ui: NativeChatUi) : NativeChatUi by ui {
    data class Item(val number: Int, val text: String, val notice: String?, val model: String,
        val effort: String, val images: JSONArray?, val canSendNow: Boolean)

    fun header(count: Int, expanded: Boolean, onToggle: () -> Unit): LinearLayout {
        val header = LinearLayout(ui.context).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        if (retroTheme) header.addView(ImageView(ui.context).apply {
            setPixelAwareImageResource(iconResource("send"))
            imageTintList = null
            contentDescription = "排队消息"
        }, LinearLayout.LayoutParams(dp(17), dp(17)).apply { rightMargin = dp(6) })
        header.addView(label("排队消息 · $count", 12, SUBTLE, true), LinearLayout.LayoutParams(0, dp(24), 1f))
        header.addView(iconButton(if (expanded) "chevron_up" else "chevron_down", if (expanded) "收起排队消息" else "展开排队消息") {
            onToggle()
        }.apply { setPadding(dp(5), dp(5), dp(5), dp(5)) }, LinearLayout.LayoutParams(dp(24), dp(24)))
        return header
    }

    fun item(data: Item, thumbnail: (JSONObject) -> ImageView, onEdit: () -> Unit,
        onSendNow: () -> Unit, onRemove: () -> Unit): LinearLayout {
        val card = LinearLayout(ui.context).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(if (retroTheme) 10 else 4), dp(if (retroTheme) 8 else 5), dp(if (retroTheme) 10 else 4), dp(if (retroTheme) 8 else 5))
            if (retroTheme) {
                background = rounded(Color.WHITE, dp(2), BORDER, dp(1))
                elevation = dp(1).toFloat()
            }
        }
        val queueMessageTextColor = if (pixelTheme) PIXEL_INK else TEXT
        card.addView(label("${data.number}.  ${data.text.ifBlank { tr("（附件消息）") }}", 12, queueMessageTextColor, translateUi = false).apply {
            maxLines = 1; ellipsize = android.text.TextUtils.TruncateAt.END; setTextIsSelectable(true)
        }, widthWrap())
        val images = data.images
        if (images != null && images.length() > 0) {
            val previews = LinearLayout(ui.context).apply { orientation = LinearLayout.HORIZONTAL }
            for (imageIndex in 0 until images.length()) {
                val image = images.optJSONObject(imageIndex) ?: continue
                previews.addView(thumbnail(image), LinearLayout.LayoutParams(dp(48), dp(48)).apply {
                    rightMargin = dp(5)
                })
            }
            val imageScroll = HorizontalScrollView(ui.context).apply {
                isHorizontalScrollBarEnabled = false
                overScrollMode = View.OVER_SCROLL_NEVER
                addView(previews, FrameLayout.LayoutParams(WRAP, MATCH))
            }
            card.addView(imageScroll, LinearLayout.LayoutParams(MATCH, dp(48)).apply { topMargin = dp(5) })
        }
        if (data.notice != null) card.addView(label(data.notice, 10, if (pixelTheme) Color.rgb(126, 91, 36) else WARNING), LinearLayout.LayoutParams(MATCH, WRAP))
        val details = LinearLayout(ui.context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        details.addView(label("${data.model}  ·  ${data.effort}", 10, if (pixelTheme) Color.rgb(74, 88, 106) else MUTED).apply {
            maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.END
        }, LinearLayout.LayoutParams(0, dp(44), 1f))
        val controls = LinearLayout(ui.context).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.END or Gravity.CENTER_VERTICAL }
        controls.addView(iconButton("edit", "修改排队消息") { onEdit() }.apply {
            setPixelAwareImageResource(if (retroTheme) iconResource("edit") else R.drawable.ic_queue_edit)
            setPadding(dp(if (retroTheme) 10 else 12), dp(if (retroTheme) 10 else 12), dp(if (retroTheme) 10 else 12), dp(if (retroTheme) 10 else 12))
        }, LinearLayout.LayoutParams(dp(44), dp(44)).apply { rightMargin = dp(8) })
        if (data.canSendNow) controls.addView(iconButton("check", "立即发送") { onSendNow() }.apply {
            setPixelAwareImageResource(if (retroTheme) iconResource("send") else R.drawable.ic_queue_send)
            imageTintList = retroIconTint(iconTint("send"))
            setPadding(dp(if (retroTheme) 10 else 12), dp(if (retroTheme) 10 else 12), dp(if (retroTheme) 10 else 12), dp(if (retroTheme) 10 else 12))
        }, LinearLayout.LayoutParams(dp(44), dp(44)).apply { rightMargin = dp(8) })
        controls.addView(iconButton("delete", "删除排队消息") { onRemove() }.apply {
            setPixelAwareImageResource(if (retroTheme) iconResource("delete") else R.drawable.ic_queue_delete)
            setPadding(dp(if (retroTheme) 10 else 12), dp(if (retroTheme) 10 else 12), dp(if (retroTheme) 10 else 12), dp(if (retroTheme) 10 else 12))
        }, LinearLayout.LayoutParams(dp(44), dp(44)))
        details.addView(controls, LinearLayout.LayoutParams(WRAP, dp(44)))
        card.addView(details, LinearLayout.LayoutParams(MATCH, dp(44)))
        return card
    }
}
