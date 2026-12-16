from fastapi import APIRouter
from .schemas import VideoToAudioRequest
from .service import video_to_audio_service

router = APIRouter(prefix="/api/tools", tags=["tools"])


@router.post("/video-to-audio")
def convert_video_to_audio(payload: VideoToAudioRequest) -> dict:
    return video_to_audio_service(payload)
