package com.sevencnup.devwisp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AnimateUiIconMotionTest {
    @Test fun `common actions receive appropriate directional feedback`() {
        assertEquals(IconMotion.SEARCH, iconMotionForResource("ic_sidebar_search"))
        assertEquals(IconMotion.REFRESH, iconMotionForResource("ic_refresh"))
        assertEquals(IconMotion.TURN, iconMotionForResource("ic_new_chat"))
        assertTrue(iconMotionForResource("ic_download")!!.sample(.5f).y > 0f)
        assertTrue(iconMotionForResource("ic_composer_send")!!.sample(.5f).y < 0f)
        assertTrue(iconMotionForResource("ic_sidebar_back")!!.sample(.5f).x < 0f)
        assertTrue(iconMotionForResource("ic_sidebar_open")!!.sample(.5f).x > 0f)
        assertNotNull(iconMotionForResource("pixel_refresh"))
    }

    @Test fun `logos and file type artwork keep their original appearance`() {
        for (name in listOf("ic_brand_codex", "ic_brand_deepseek", "ic_launcher_foreground",
            "ic_package_foreground", "file_icon_python", "pixel_frame_active", "devwisp")) {
            assertNull(name, iconMotionForResource(name))
        }
    }

    @Test fun `all feedback finishes in its original position and size`() {
        for (motion in IconMotion.entries) {
            assertTrue(motion.durationMillis in 1..600)
            val first = motion.sample(0f)
            val last = motion.sample(1f)
            assertEquals(0f, first.rotation, .001f)
            assertEquals(0f, last.rotation % 360f, .001f)
            assertEquals(0f, last.x, .001f)
            assertEquals(0f, last.y, .001f)
            assertEquals(1f, last.scale, .001f)
        }
    }
}
