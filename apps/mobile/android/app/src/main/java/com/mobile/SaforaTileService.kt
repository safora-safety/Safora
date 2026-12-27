package com.mobile

import android.os.Build
import android.os.Handler
import android.os.Looper
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import android.util.Log
import androidx.annotation.RequiresApi

/**
 * TRG-3: Android Quick Settings tile that fires NativeSosSender with 1 tap.
 * Shows "Sending..." until the dispatch callback reports success or failure.
 */
@RequiresApi(Build.VERSION_CODES.N)
class SaforaTileService : TileService() {

    private val handler = Handler(Looper.getMainLooper())

    override fun onStartListening() {
        super.onStartListening()
        resetTile()
    }

    override fun onStopListening() {
        handler.removeCallbacksAndMessages(null)
        super.onStopListening()
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    override fun onClick() {
        super.onClick()
        handler.removeCallbacksAndMessages(null)
        Log.i("SaforaTileService", "Quick Settings SOS tile tapped")
        qsTile?.let { tile ->
            tile.state = Tile.STATE_ACTIVE
            tile.label = "Sending..."
            tile.updateTile()
        }
        NativeSosSender.triggerFromBackground(applicationContext, "quick_tile") { ok, label ->
            handler.post {
                val stillSending = !ok && label == "Sending..."
                qsTile?.let { tile ->
                    tile.state = if (ok || stillSending) Tile.STATE_ACTIVE else Tile.STATE_INACTIVE
                    tile.label = label
                    tile.updateTile()
                }
                if (!stillSending) {
                    handler.postDelayed({ resetTile() }, 4000L)
                }
            }
        }
    }

    private fun resetTile() {
        qsTile?.let { tile ->
            tile.state = Tile.STATE_INACTIVE
            tile.label = "Safora SOS"
            tile.updateTile()
        }
    }
}
