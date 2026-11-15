#!/usr/bin/env bash
# Fetches the OpenCV Zoo ONNX models used by face attendance.
set -euo pipefail
cd "$(dirname "$0")/.." && mkdir -p models
base=https://github.com/opencv/opencv_zoo/raw/main/models
curl -fL -o models/yunet.onnx "$base/face_detection_yunet/face_detection_yunet_2023mar.onnx"
curl -fL -o models/sface.onnx "$base/face_recognition_sface/face_recognition_sface_2021dec.onnx"
ls -la models
