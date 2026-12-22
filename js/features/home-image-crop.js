(function () {
    'use strict';

    const maximumZoom = 4;
    const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
    const numberOr = (value, fallback) => Number.isFinite(value) ? value : fallback;

    function normalize(crop) {
        return {
            zoom: clamp(numberOr(crop?.zoom, 1), 1, maximumZoom),
            x: clamp(numberOr(crop?.x, .5), 0, 1),
            y: clamp(numberOr(crop?.y, .5), 0, 1)
        };
    }

    function coveredSize(width, height, ratio, zoom) {
        const imageWidth = Math.max(width, height * ratio) * zoom;
        return { width: imageWidth, height: imageWidth / ratio };
    }

    function anchorAt(crop, frame, point) {
        const size = coveredSize(frame.width, frame.height, crop.ratio, crop.zoom);
        return {
            x: (point.x + (size.width - frame.width) * crop.x) / size.width,
            y: (point.y + (size.height - frame.height) * crop.y) / size.height
        };
    }

    function positionAt(crop, frame, anchor, point, zoom) {
        zoom = clamp(zoom, 1, maximumZoom);
        const size = coveredSize(frame.width, frame.height, crop.ratio, zoom);
        const horizontal = size.width - frame.width;
        const vertical = size.height - frame.height;
        return {
            ratio: crop.ratio, zoom,
            x: horizontal > 0.01 ? clamp((anchor.x * size.width - point.x) / horizontal, 0, 1) : crop.x,
            y: vertical > 0.01 ? clamp((anchor.y * size.height - point.y) / vertical, 0, 1) : crop.y
        };
    }

    function apply(target, savedCrop) {
        const crop = normalize(savedCrop);
        const ratio = savedCrop?.ratio;
        const { clientWidth: width, clientHeight: height } = target;
        const zoom = crop.zoom * 100 + '%';
        const size = width && height && Number.isFinite(ratio) && ratio > 0
            ? (width / height >= ratio ? zoom + ' auto' : 'auto ' + zoom)
            : 'cover';
        target.style.setProperty('--hs-image-size', size);
        target.style.setProperty('--hs-image-position', crop.x * 100 + '% ' + crop.y * 100 + '%');
    }

    async function edit(source, savedCrop, target, title, {onReplace, allowRotation = false, allowRemove = false} = {}) {
        const image = new Image();
        image.alt = '';
        image.draggable = false;
        await new Promise((resolve, reject) => {
            image.onload = resolve;
            image.onerror = () => reject(new Error('图片无法读取，请重新选择。'));
            image.src = source;
        });

        let ratio = image.naturalWidth / image.naturalHeight;
        let rotation = 0;
        const rotated = document.createElement('canvas');
        rotated.setAttribute('aria-hidden', 'true');
        let picture = image;
        let crop = { ...normalize(savedCrop), ratio };
        const phone = target.closest('.partner-phone');
        if (phone && !phone.hasAttribute('open')) return null;
        const dialog = document.createElement(phone ? 'div' : 'dialog');
        dialog.className = 'hs-image-crop';
        let close = value => dialog.close(value);
        dialog.setAttribute('aria-labelledby', 'hs-image-crop-title');
        dialog.innerHTML = `
            <form method="dialog">
                <h2 id="hs-image-crop-title"></h2>
                <div class="hs-crop-frame" tabindex="0" aria-label="取景预览，可用方向键移动图片"></div>
                <p>拖动调整位置，用双指或滑杆缩放。</p>
                <label class="hs-crop-zoom">缩放 <input type="range" min="100" max="400" step="1"><output></output></label>
                <div class="hs-crop-actions">
                    ${onReplace ? '<button type="button" class="hs-crop-replace">更换照片</button>' : ''}
                    ${allowRemove ? '<button type="button" class="hs-crop-remove">移除照片</button>' : ''}
                    ${allowRotation ? '<button type="button" class="hs-crop-rotate">旋转 90°</button>' : ''}
                    <button type="button" class="hs-crop-reset">重置</button>
                    <button value="cancel">取消</button>
                    <button value="save" class="hs-crop-save">保存取景</button>
                </div>
            </form>`;
        dialog.querySelector('h2').textContent = title;
        dialog.querySelector('.hs-crop-replace')?.addEventListener('click', () => {
            close('replace');
            onReplace();
        });
        dialog.querySelector('.hs-crop-remove')?.addEventListener('click', () => close('remove'));
        const frame = dialog.querySelector('.hs-crop-frame');
        const slider = dialog.querySelector('input');
        const output = dialog.querySelector('output');
        const fallbackAspect = target.id === 'hs-home' ? window.innerWidth / window.innerHeight : 1.8;
        const aspect = target.clientWidth && target.clientHeight ? target.clientWidth / target.clientHeight : fallbackAspect;
        frame.style.setProperty('--hs-crop-aspect', aspect);
        frame.append(picture);

        const frameSize = () => ({ width: frame.clientWidth, height: frame.clientHeight });
        function render() {
            const { width, height } = frameSize();
            const size = coveredSize(width, height, ratio, crop.zoom);
            picture.style.width = size.width + 'px';
            picture.style.height = size.height + 'px';
            picture.style.left = (width - size.width) * crop.x + 'px';
            picture.style.top = (height - size.height) * crop.y + 'px';
            slider.value = Math.round(crop.zoom * 100);
            output.value = slider.value + '%';
        }

        const pointers = new Map();
        let gesture;
        function measure() {
            const [first, second] = pointers.values();
            if (!second) return { point: first, distance: 0 };
            return {
                point: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
                distance: Math.hypot(first.x - second.x, first.y - second.y)
            };
        }
        function rebaseGesture() {
            if (!pointers.size) { gesture = null; return; }
            const { point, distance } = measure();
            gesture = { anchor: anchorAt(crop, frameSize(), point), distance, zoom: crop.zoom };
        }
        function pointFrom(event) {
            const bounds = frame.getBoundingClientRect();
            return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
        }
        frame.addEventListener('pointerdown', event => {
            if (event.button !== 0 || pointers.size === 2) return;
            pointers.set(event.pointerId, pointFrom(event));
            frame.setPointerCapture(event.pointerId);
            rebaseGesture();
        });
        frame.addEventListener('pointermove', event => {
            if (!pointers.has(event.pointerId)) return;
            pointers.set(event.pointerId, pointFrom(event));
            const { point, distance } = measure();
            const zoom = gesture.distance > 0 ? gesture.zoom * distance / gesture.distance : gesture.zoom;
            crop = positionAt(crop, frameSize(), gesture.anchor, point, zoom);
            render();
        });
        const release = event => {
            if (pointers.delete(event.pointerId)) rebaseGesture();
        };
        for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) frame.addEventListener(event, release);

        slider.addEventListener('input', () => {
            const size = frameSize();
            const center = { x: size.width / 2, y: size.height / 2 };
            crop = positionAt(crop, size, anchorAt(crop, size, center), center, Number(slider.value) / 100);
            rebaseGesture();
            render();
        });
        frame.addEventListener('keydown', event => {
            const offset = { ArrowLeft: [-.05, 0], ArrowRight: [.05, 0], ArrowUp: [0, -.05], ArrowDown: [0, .05] }[event.key];
            if (!offset) return;
            event.preventDefault();
            crop = { ...normalize({ ...crop, x: crop.x + offset[0], y: crop.y + offset[1] }), ratio };
            render();
        });
        function renderRotation() {
            const previousPicture = picture;
            picture = rotation ? rotated : image;
            if (picture !== previousPicture) previousPicture.replaceWith(picture);
            if (rotation) {
                const swapSides = rotation % 2 === 1;
                rotated.width = swapSides ? image.naturalHeight : image.naturalWidth;
                rotated.height = swapSides ? image.naturalWidth : image.naturalHeight;
                const context = rotated.getContext('2d');
                context.translate(rotated.width / 2, rotated.height / 2);
                context.rotate(rotation * Math.PI / 2);
                context.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2);
            }
            ratio = rotation ? rotated.width / rotated.height : image.naturalWidth / image.naturalHeight;
        }
        dialog.querySelector('.hs-crop-rotate')?.addEventListener('click', () => {
            rotation = (rotation + 1) % 4;
            renderRotation();
            crop = { ...crop, ratio };
            render();
        });
        dialog.querySelector('.hs-crop-reset').addEventListener('click', () => {
            if (rotation) {
                rotation = 0;
                renderRotation();
            }
            crop = { ...normalize(), ratio };
            rebaseGesture();
            render();
        });

        return new Promise((resolve,reject) => {
            const observer = new ResizeObserver(() => { render(); rebaseGesture(); });
            const opener = document.activeElement;
            let overlay;
            let siblings = [];
            const finish = value => {
                observer.disconnect();
                phone?.removeEventListener('close',cancel);
                for (const sibling of siblings) sibling.inert = false;
                (overlay || dialog).remove();
                if (phone?.hasAttribute('open') && opener?.isConnected) opener.focus({preventScroll:true});
                if (allowRemove && value === 'remove') return resolve({removed:true});
                if (value !== 'save') return resolve(null);
                resolve(rotation ? {...crop,rotatedSource:rotated.toDataURL('image/jpeg',.88)} : crop);
            };
            const cancel = () => finish('cancel');
            if (phone) {
                overlay = document.createElement('div');
                overlay.className = 'hs-image-crop-overlay';
                dialog.setAttribute('role','dialog');
                dialog.setAttribute('aria-modal','true');
                siblings = [...phone.children].filter(node => !node.inert);
                for (const sibling of siblings) sibling.inert = true;
                overlay.append(dialog);
                phone.append(overlay);
                close = finish;
                phone.addEventListener('close',cancel,{once:true});
                dialog.querySelector('form').addEventListener('submit',event => {
                    event.preventDefault();
                    close(event.submitter?.value || 'cancel');
                });
                overlay.addEventListener('keydown',event => {
                    if (event.key !== 'Escape') return;
                    event.preventDefault();
                    event.stopPropagation();
                    cancel();
                });
                frame.focus({preventScroll:true});
            } else {
                document.body.append(dialog);
                dialog.addEventListener('close',() => finish(dialog.returnValue),{once:true});
                try { dialog.showModal(); }
                catch (error) {
                    dialog.remove();
                    reject(error);
                    return;
                }
            }
            observer.observe(frame);
            render();
        });
    }

    function bindEditGesture(target, edit, isAllowed = () => true) {
        let firstTap, touchStart;
        let touchEdit = -Infinity;
        function allowed(event) {
            return !target.closest('[inert]') && isAllowed(event);
        }
        target.addEventListener('dblclick', event => {
            if (allowed(event) && performance.now() - touchEdit > 500) edit();
        });
        target.addEventListener('pointerdown', event => {
            if (event.pointerType !== 'touch' || !event.isPrimary) return;
            touchStart = allowed(event) ? {id: event.pointerId, x: event.clientX, y: event.clientY} : null;
            if (!touchStart) firstTap = null;
        });
        target.addEventListener('pointerup', event => {
            if (touchStart?.id !== event.pointerId) return;
            const start = touchStart;
            touchStart = null;
            const { clientX: x, clientY: y, timeStamp: time } = event;
            if (!allowed(event) || Math.hypot(x - start.x, y - start.y) >= 12) {
                firstTap = null;
                return;
            }
            if (firstTap && time - firstTap.time < 350 && Math.hypot(x - firstTap.x, y - firstTap.y) < 30) {
                firstTap = null;
                touchEdit = performance.now();
                edit();
            } else firstTap = { x, y, time };
        });
        target.addEventListener('pointercancel', () => { firstTap = touchStart = null; });
        target.addEventListener('keydown', event => {
            if (event.target !== target || !allowed(event) || !['Enter', ' '].includes(event.key)) return;
            event.preventDefault();
            if (!event.repeat) edit();
        });
    }

    window.HomeImageCrop = { edit, apply, bindEditGesture };
})();
