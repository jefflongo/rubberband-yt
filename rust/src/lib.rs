use std::os::raw::c_void;
use std::ptr;

use rubberband::{Options, Stretcher};

struct Bridge {
    rb: Stretcher,
    channels: usize,
    max_frames: usize,
    input: Box<[f32]>,
    output: Box<[f32]>,
}

const MAX_CHANNELS: usize = 8;

#[inline]
unsafe fn bridge_mut<'a>(handle: *mut c_void) -> Option<&'a mut Bridge> {
    unsafe { handle.cast::<Bridge>().as_mut() }
}

#[inline]
unsafe fn bridge_ref<'a>(handle: *mut c_void) -> Option<&'a Bridge> {
    unsafe { handle.cast::<Bridge>().as_ref() }
}

/// Create a Rubber Band instance for audio with sample rate `sample_rate`, `channels` channels, and
/// buffer size `max_frames`.
#[unsafe(no_mangle)]
pub extern "C" fn rb_create(sample_rate: i32, channels: i32, max_frames: i32) -> *mut c_void {
    if sample_rate <= 0 || channels < 1 || channels > MAX_CHANNELS as i32 || max_frames < 1 {
        return ptr::null_mut();
    }

    let channels = channels as usize;
    let max_frames = max_frames as usize;
    let samples = channels * max_frames;

    let options = Options::PROCESS_REALTIME
        | Options::ENGINE_FINER
        | Options::PITCH_HIGH_QUALITY
        | Options::CHANNELS_TOGETHER;
    let mut rb = Stretcher::new(sample_rate as u32, channels as u32, options, 1.0, 1.0);
    rb.set_max_process_size(max_frames as u32);

    let bridge = Box::new(Bridge {
        rb,
        channels,
        max_frames,
        input: vec![0.0; samples].into_boxed_slice(),
        output: vec![0.0; samples].into_boxed_slice(),
    });

    Box::into_raw(bridge) as *mut c_void
}

/// Destroys the Rubber Band instance.
///
/// # Safety
///
/// `handle` must come from [`rb_create`] and must not be used afterwards.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rb_destroy(handle: *mut c_void) {
    if !handle.is_null() {
        drop(unsafe { Box::from_raw(handle.cast::<Bridge>()) });
    }
}

/// Resets the internal state of the Rubber Band instance.
///
/// # Safety
///
/// `handle` must be a live pointer returned by [`rb_create`].
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rb_reset(handle: *mut c_void) {
    if let Some(bridge) = unsafe { bridge_mut(handle) } {
        bridge.rb.reset();
        bridge.input.fill(0.0);
        bridge.output.fill(0.0);
    }
}

/// Set the pitch scale from a playback rate: a rate of 0.5 shifts the pitch up one octave
/// and 2.0 shifts it down one octave, compensating for the pitch change the media element
/// applies to slowed playback.
///
/// # Safety
///
/// `handle` must be a live pointer returned by [`rb_create`].
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rb_set_rate(handle: *mut c_void, rate: f64) {
    if let Some(bridge) = unsafe { bridge_mut(handle) }
        && rate > 0.0
    {
        bridge.rb.set_time_ratio(1.0);
        bridge.rb.set_pitch_scale(1.0 / rate);
    }
}

/// Preferred number of silent input samples before the first real audio.
///
/// # Safety
///
/// `handle` must be a live pointer returned by [`rb_create`].
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rb_preferred_start_pad(handle: *mut c_void) -> i32 {
    if let Some(bridge) = unsafe { bridge_ref(handle) } {
        bridge.rb.preferred_start_pad() as i32
    } else {
        0
    }
}

/// Output latency in samples for the current pitch/time scales.
///
/// # Safety
///
/// `handle` must be a live pointer returned by [`rb_create`].
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rb_start_delay(handle: *mut c_void) -> i32 {
    if let Some(bridge) = unsafe { bridge_ref(handle) } {
        bridge.rb.start_delay() as i32
    } else {
        0
    }
}

/// Retrieve a raw pointer to the input sample buffer.
///
/// # Safety
///
/// `handle` must be a live pointer returned by [`rb_create`]. The returned
/// pointer stays valid until [`rb_destroy`] and must not be freed by the caller.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rb_input(handle: *mut c_void) -> *mut f32 {
    if let Some(bridge) = unsafe { bridge_mut(handle) } {
        bridge.input.as_mut_ptr()
    } else {
        ptr::null_mut()
    }
}

/// Retrieve a raw pointer to the output sample buffer.
///
/// # Safety
///
/// `handle` must be a live pointer returned by [`rb_create`]. The returned
/// pointer stays valid until [`rb_destroy`] and must not be freed by the caller.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rb_output(handle: *mut c_void) -> *mut f32 {
    if let Some(bridge) = unsafe { bridge_mut(handle) } {
        bridge.output.as_mut_ptr()
    } else {
        ptr::null_mut()
    }
}

/// Process `frames` sample frames from the input buffer.
/// # Safety
///
/// `handle` must be a live pointer returned by [`rb_create`], and `frames` must
/// not exceed the `max_frames` value it was created with.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rb_process(handle: *mut c_void, frames: i32) {
    if let Some(bridge) = unsafe { bridge_mut(handle) } {
        if frames < 1 {
            return;
        }
        let frames = (frames as usize).min(bridge.max_frames);

        let mut channels: [&[f32]; MAX_CHANNELS] = [&[]; MAX_CHANNELS];
        for (slot, channel) in channels
            .iter_mut()
            .zip(bridge.input.chunks(bridge.max_frames))
        {
            *slot = &channel[..frames];
        }

        bridge.rb.process(&channels[..bridge.channels], false);
    }
}

/// Returns the number of available output samples frames. Returns -1 if the source has been
/// drained.
///
/// # Safety
///
/// `handle` must be a live pointer returned by [`rb_create`].
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rb_available(handle: *mut c_void) -> i32 {
    if let Some(bridge) = unsafe { bridge_ref(handle) } {
        match bridge.rb.available() {
            Some(available) => available as i32,
            None => -1,
        }
    } else {
        0
    }
}

/// Request loading of `frames` samples frames into the output buffer, returns the actual number of
/// loaded sample frames.
///
/// # Safety
///
/// `handle` must be a live pointer returned by [`rb_create`], and `frames` must
/// not exceed the `max_frames` value it was created with.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rb_retrieve(handle: *mut c_void, frames: i32) -> i32 {
    if let Some(bridge) = unsafe { bridge_mut(handle) } {
        if frames < 1 {
            return 0;
        }
        let frames = (frames as usize).min(bridge.max_frames);

        let mut channels: [&mut [f32]; MAX_CHANNELS] = Default::default();
        for (slot, channel) in channels
            .iter_mut()
            .zip(bridge.output.chunks_mut(bridge.max_frames))
        {
            *slot = &mut channel[..frames];
        }

        bridge.rb.retrieve(&mut channels[..bridge.channels]) as i32
    } else {
        0
    }
}
