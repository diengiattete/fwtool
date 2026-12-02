import { ESPLoader, Transport } from "https://esm.sh/esptool-js@0.4.3";

// Danh sách nguồn tải firmware (ưu tiên đúng link raw bạn cung cấp)
const FIRMWARE_SOURCES = [
    "https://raw.githubusercontent.com/diengiattete/X2ticket/refs/heads/main/espc3dev/fullfw.bin",
    "https://raw.githubusercontent.com/diengiattete/X2ticket/main/espc3dev/fullfw.bin",
    "https://cdn.jsdelivr.net/gh/diengiattete/X2ticket@refs/heads/main/espc3dev/fullfw.bin",
    "https://api.allorigins.win/raw?url=" + encodeURIComponent("https://raw.githubusercontent.com/diengiattete/X2ticket/refs/heads/main/espc3dev/fullfw.bin")
];

// Global State Variables
let device = null;
let transport = null;
let esploader = null;
let singleFile = null; // Object: { file, data, offset }

// Serial Monitor Standalone State
let termPort = null;
let termReader = null;
let termWriter = null;
let isTermConnected = false;

// UI Element References
const btnConnect = document.getElementById('btn-connect');
const btnDisconnect = document.getElementById('btn-disconnect');
const btnHardReset = document.getElementById('btn-hard-reset');
const btnProgram = document.getElementById('btn-program');
const btnErase = document.getElementById('btn-erase');
const connectedControls = document.getElementById('connected-controls');
const connStatusTag = document.getElementById('conn-status-tag');
const fileInput = document.getElementById('file-input');
const dropZone = document.getElementById('drop-zone');
const autoReconnectToggle = document.getElementById('auto-reconnect-toggle');

// Initial setup check & Auto load default firmware on start
window.addEventListener('DOMContentLoaded', async () => {
    const badge = document.getElementById('webserial-badge');
    if (!("serial" in navigator)) {
        badge.className = "flex items-center text-[11px] font-medium px-2.5 py-1 rounded-md bg-red-500/10 text-red-400 border border-red-500/20";
        badge.innerHTML = `<span class="w-1.5 h-1.5 rounded-full bg-red-400 mr-1.5"></span><span>WebSerial Không Hỗ Trợ</span>`;
        appendFlasherLog("[ERROR] Trình duyệt này không hỗ trợ Web Serial API. Hãy dùng Google Chrome hoặc MS Edge!", 'error');
        btnConnect.disabled = true;
    } else {
        appendFlasherLog("[SYSTEM] Thư viện esptool-js 0.4.3 đã sẵn sàng.", 'system');
    }

    setupDragAndDrop();

    // Tự động tải ngầm file firmware mặc định
    await loadDefaultFirmwareSilently();
});

// HÀM XÁC ĐỊNH OFFSET TỰ ĐỘNG THEO DUNG LƯỢNG FILE (2.5MB = 2.5 * 1024 * 1024 bytes)
function detectAutoOffset(fileSizeBytes) {
    const threshold = 2.5 * 1024 * 1024; // 2.5 MB
    return fileSizeBytes >= threshold ? "0x0" : "0x10000";
}

// TẢI FIRMWARE MẶC ĐỊNH TỪ SERVER
async function loadDefaultFirmwareSilently() {
    const container = document.getElementById('file-container');
    container.innerHTML = `
        <div id="empty-file-state" class="text-center py-2.5 border border-slate-800/60 rounded-lg bg-slate-900/30 flex items-center justify-center gap-2">
            <i class="fa-solid fa-spinner animate-spin text-cyan-400 text-xs"></i>
            <p class="text-[11px] text-slate-400">Đang tự động tải Firmware hệ thống...</p>
        </div>`;

    appendFlasherLog("[NETWORK] Đang tải Firmware hệ thống (fullfw.bin)...", 'info');

    let loadedBuffer = null;
    let lastError = "";

    for (let i = 0; i < FIRMWARE_SOURCES.length; i++) {
        const baseUrl = FIRMWARE_SOURCES[i];
        const url = baseUrl.includes("?") ? `${baseUrl}&t=${Date.now()}` : `${baseUrl}?t=${Date.now()}`;

        try {
            const response = await fetch(url, { cache: "no-store" });
            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`);
            }

            const buffer = await response.arrayBuffer();
            if (!buffer || buffer.byteLength < 1024) {
                // Kiểm tra xem có phải file Git LFS pointer hay file rỗng không
                const previewText = new TextDecoder().decode(buffer.slice(0, 100));
                if (previewText.includes("git-lfs.github.com")) {
                    throw new Error("File đang lưu dưới dạng Git LFS pointer (không phải binary trực tiếp)");
                }
                throw new Error(`Dữ liệu không hợp lệ (${buffer ? buffer.byteLength : 0} bytes)`);
            }

            loadedBuffer = buffer;
            break;
        } catch (err) {
            lastError = err.message;
            appendFlasherLog(`[NETWORK] Nguồn #${i + 1} không khả dụng (${err.message}), thử nguồn tiếp theo...`, 'warn');
        }
    }

    if (!loadedBuffer) {
        appendFlasherLog(`[ERROR] Không thể tải firmware mặc định (${lastError}). Vui lòng kéo thả file .bin thủ công!`, 'error');
        renderSingleFileUI();
        return;
    }

    const binaryStr = binaryToByteString(new Uint8Array(loadedBuffer));
    const fileSize = loadedBuffer.byteLength;
    const autoOffset = detectAutoOffset(fileSize);
    const sizeInMB = (fileSize / (1024 * 1024)).toFixed(2);
    const sizeLabel = fileSize >= 1024 * 1024 ? `${sizeInMB} MB` : `${(fileSize / 1024).toFixed(1)} KB`;

    singleFile = {
        file: {
            name: "fullfw.bin (Mặc Định)",
            size: fileSize
        },
        data: binaryStr,
        offset: autoOffset
    };

    renderSingleFileUI();
    appendFlasherLog(`[SUCCESS] Đã tải Firmware fullfw.bin (${sizeLabel}) -> Tự động đặt Offset: ${autoOffset}`, 'success');
}

window.reloadDefaultFirmware = async function() {
    await loadDefaultFirmwareSilently();
};

window.switchTab = function(tab) {
    const flashBtn = document.getElementById('tab-btn-flash');
    const termBtn = document.getElementById('tab-btn-terminal');
    const flashContent = document.getElementById('tab-content-flash');
    const termContent = document.getElementById('tab-content-terminal');

    if (tab === 'flash') {
        flashBtn.className = "flex-1 py-1.5 px-3 rounded-lg font-medium text-xs transition-all flex items-center justify-center gap-1.5 bg-slate-800 text-cyan-400 shadow";
        termBtn.className = "flex-1 py-1.5 px-3 rounded-lg font-medium text-xs transition-all flex items-center justify-center gap-1.5 text-slate-400 hover:text-slate-200 hover:bg-slate-900";
        flashContent.classList.remove('hidden');
        termContent.classList.add('hidden');
    } else {
        termBtn.className = "flex-1 py-1.5 px-3 rounded-lg font-medium text-xs transition-all flex items-center justify-center gap-1.5 bg-slate-800 text-cyan-400 shadow";
        flashBtn.className = "flex-1 py-1.5 px-3 rounded-lg font-medium text-xs transition-all flex items-center justify-center gap-1.5 text-slate-400 hover:text-slate-200 hover:bg-slate-900";
        termContent.classList.remove('hidden');
        flashContent.classList.add('hidden');
    }
};

window.toggleModal = function(id) {
    document.getElementById(id).classList.toggle('hidden');
};

async function doConnectDevice(targetPort = null) {
    try {
        if (isTermConnected) {
            appendFlasherLog("[SYSTEM] Đang tự động đóng Serial Monitor...", 'warn');
            await disconnectSerialMonitor();
        }

        if (transport || device) {
            appendFlasherLog("[SYSTEM] Đang dọn dẹp kết nối Serial cũ...", 'warn');
            await disconnectDevice();
        }

        if (targetPort) {
            device = targetPort;
        } else {
            appendFlasherLog("[SYSTEM] Đang mở cửa sổ chọn cổng COM USB...", 'info');
            device = await navigator.serial.requestPort();
        }
        
        if (device.readable || device.writable) {
            await device.close();
        }

        transport = new Transport(device);
        const baud = parseInt(document.getElementById('baud-rate-select').value);

        esploader = new ESPLoader({
            transport: transport,
            baudrate: baud,
            terminal: {
                clean: () => {},
                writeLine: (data) => appendFlasherLog(data, 'info'),
                write: (data) => appendFlasherLog(data, 'info')
            }
        });

        appendFlasherLog("[SYSTEM] Đang kết nối Bootloader...", 'info');
        const chipName = await esploader.main();
        appendFlasherLog(`[SUCCESS] ĐÃ DÒ THẤY CHIP: ${chipName}`, 'success');

        let macAddr = "--";
        let flashSize = "--";
        let features = "WiFi";
        let cores = "1 Core";
        let model = chipName;
        let xtal = "--";

        try {
            macAddr = await esploader.chip.readMac(esploader);
        } catch(e) {}

        try {
            flashSize = await esploader.getFlashSize();
        } catch(e) {
            flashSize = "Detected (Auto)";
        }

        const onlineData = await fetchChipOnlineDetails(chipName);
        if (onlineData) {
            model = onlineData.model || model;
            cores = onlineData.cores || cores;
            features = onlineData.features || features;
            xtal = onlineData.xtal || xtal;
        }

        updateDeviceUI(true, {
            chipName,
            model,
            macAddr,
            flashSize,
            features,
            cores,
            xtal
        });

    } catch (err) {
        console.error(err);
        appendFlasherLog(`[ERROR] Lỗi kết nối COM / Bootloader: ${err.message}`, 'error');
        await disconnectDevice();
    }
}

btnConnect.addEventListener('click', async () => {
    await doConnectDevice();
});

async function fetchChipOnlineDetails(chipName) {
    try {
        let details = {
            model: chipName,
            cores: "Dual Core",
            features: "WiFi, BLE, Embedded Flash",
            xtal: "40 MHz"
        };

        const lowerName = chipName.toLowerCase();
        if (lowerName.includes("esp8266")) {
            details.cores = "Single Core 32-bit RISC";
            details.features = "Wi-Fi 802.11 b/g/n";
            details.xtal = "26 MHz / 40 MHz";
        } else if (lowerName.includes("esp32-c3")) {
            details.cores = "Single Core RISC-V 160MHz";
            details.features = "Wi-Fi + BLE 5.0";
            details.xtal = "40 MHz";
        } else if (lowerName.includes("esp32-s3")) {
            details.cores = "Dual Core Xtensa LX7 240MHz";
            details.features = "Wi-Fi + BLE 5.0 + Vector Ext";
            details.xtal = "40 MHz";
        } else if (lowerName.includes("esp32-s2")) {
            details.cores = "Single Core Xtensa LX7 240MHz";
            details.features = "Wi-Fi, OTG USB";
            details.xtal = "40 MHz";
        } else if (lowerName.includes("esp32")) {
            details.cores = "Dual Core Xtensa LX6 240MHz";
            details.features = "Wi-Fi + Bluetooth v4.2 BR/EDR & BLE";
            details.xtal = "40 MHz";
        }

        return details;
    } catch (e) {
        return null;
    }
}

btnDisconnect.addEventListener('click', async () => {
    await disconnectDevice();
});

async function disconnectDevice() {
    try {
        if (transport) {
            await transport.disconnect();
        }
    } catch (e) {
        console.error(e);
    }
    device = null;
    transport = null;
    esploader = null;
    updateDeviceUI(false);
    appendFlasherLog("[SYSTEM] Đã ngắt kết nối với mạch ESP.", 'system');
}

btnHardReset.addEventListener('click', async () => {
    if (esploader) {
        try {
            appendFlasherLog("[SYSTEM] Đang gửi xung Hard Reset (RTS/DTR)...", 'info');
            await esploader.hardReset();
            appendFlasherLog("[SUCCESS] Chip ESP đã được Hard Reset thành công!", 'success');
        } catch (err) {
            appendFlasherLog(`[ERROR] Reset thất bại: ${err.message}`, 'error');
        }
    }
});

btnErase.addEventListener('click', async () => {
    if (!esploader) return;
    if (confirm("BẠN CÓ CHẮC CHẮN MUỐN XÓA TẤT CẢ DỮ LIỆU FLASH KHÔNG?\nHành động này không thể hoàn tác.")) {
        try {
            appendFlasherLog("[SYSTEM] Đang xóa toàn bộ chip Flash (Vui lòng đợi vài giây)...", 'warn');
            btnErase.disabled = true;
            await esploader.eraseFlash();
            appendFlasherLog("[SUCCESS] ĐÃ XÓA SẠCH BỘ NHỚ FLASH THÀNH CÔNG!", 'success');
        } catch (err) {
            appendFlasherLog(`[ERROR] Lỗi Erase Flash: ${err.message}`, 'error');
        } finally {
            btnErase.disabled = false;
        }
    }
});

btnProgram.addEventListener('click', async () => {
    if (!esploader || !singleFile) {
        alert("Vui lòng kết nối ESP và đảm bảo file firmware đã sẵn sàng!");
        return;
    }

    const offsetHex = parseInt(singleFile.offset, 16);
    if (isNaN(offsetHex)) {
        appendFlasherLog(`[ERROR] Địa chỉ Offset không hợp lệ: ${singleFile.offset}`, 'error');
        return;
    }

    const flashOptions = [{
        data: singleFile.data,
        address: offsetHex
    }];

    const progressContainer = document.getElementById('flash-progress-container');
    const progressBar = document.getElementById('flash-progress-bar');
    const percentText = document.getElementById('flash-percent-text');
    const statusText = document.getElementById('flash-status-text');

    progressContainer.classList.remove('hidden');
    progressBar.style.width = '0%';
    percentText.innerText = '0%';
    btnProgram.disabled = true;

    const savedPort = device;

    try {
        appendFlasherLog(`[SYSTEM] Bắt đầu nạp Firmware vào vị trí Offset: ${singleFile.offset}...`, 'info');

        await esploader.writeFlash({
            fileArray: flashOptions,
            flashSize: 'keep',
            eraseAll: false,
            compress: true,
            reportProgress: (fileIdx, written, total) => {
                const pct = Math.floor((written / total) * 100);
                progressBar.style.width = `${pct}%`;
                percentText.innerText = `${pct}%`;
                statusText.innerHTML = `<i class="fa-solid fa-spinner animate-spin"></i> Đang nạp Firmware (${pct}%)`;
            }
        });

        appendFlasherLog("[SUCCESS] NẠP FIRMWARE HOÀN TẤT THÀNH CÔNG 100%!", 'success');
        appendFlasherLog("[SYSTEM] Đang tự động Hard Reset mạch...", 'info');
        await esploader.hardReset();

        appendFlasherLog("[SYSTEM] Đang tự động ngắt kết nối cổng...", 'warn');
        await disconnectDevice();

        if (autoReconnectToggle.checked && savedPort) {
            appendFlasherLog("[SYSTEM] Công tắc bật: Đang tự động kết nối lại cổng vừa chọn...", 'info');
            await new Promise(r => setTimeout(r, 1000));
            await doConnectDevice(savedPort);
            appendFlasherLog("[SUCCESS] ĐÃ TỰ ĐỘNG KẾT NỐI LẠI CỔNG THÀNH CÔNG!", 'success');
        } else {
            appendFlasherLog("[SYSTEM] Đã ngắt kết nối an toàn. Bật công tắc gạt ở cột bên trái nếu muốn tự động kết nối lại lần sau.", 'info');
        }

    } catch (err) {
        console.error(err);
        appendFlasherLog(`[ERROR] Quá trình nạp thất bại: ${err.message}`, 'error');
    } finally {
        btnProgram.disabled = false;
    }
});

function setupDragAndDrop() {
    dropZone.addEventListener('click', () => fileInput.click());
    
    dropZone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropZone.classList.add('drag-over');
    });

    dropZone.addEventListener('dragleave', () => {
        dropZone.classList.remove('drag-over');
    });

    dropZone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropZone.classList.remove('drag-over');
        if (e.dataTransfer.files.length > 0) {
            processSingleFile(e.dataTransfer.files[0]);
        }
    });

    fileInput.addEventListener('change', (e) => {
        if (e.target.files.length > 0) {
            processSingleFile(e.target.files[0]);
        }
    });
}

async function processSingleFile(file) {
    if (!file.name.endsWith('.bin')) {
        alert("Chỉ chấp nhận định dạng file .bin!");
        return;
    }

    const reader = new FileReader();
    reader.onload = (e) => {
        const arrayBuffer = e.target.result;
        const binaryStr = binaryToByteString(new Uint8Array(arrayBuffer));
        
        const autoOffset = detectAutoOffset(file.size);
        const sizeInMB = (file.size / (1024 * 1024)).toFixed(2);

        singleFile = {
            file: file,
            data: binaryStr,
            offset: autoOffset
        };

        renderSingleFileUI();
        appendFlasherLog(`[SYSTEM] Đã chọn file: ${file.name} (${sizeInMB} MB) -> Tự động đặt Offset: ${autoOffset}`, 'info');
    };
    reader.readAsArrayBuffer(file);
}

// Giải mã nhị phân chuẩn ISO-8859-1 (latin1)
function binaryToByteString(uint8Array) {
    return new TextDecoder('latin1').decode(uint8Array);
}

window.renderSingleFileUI = function() {
    const container = document.getElementById('file-container');
    
    if (!singleFile) {
        container.innerHTML = `
            <div id="empty-file-state" class="text-center py-2.5 border border-slate-800/60 rounded-lg bg-slate-900/30 flex items-center justify-center gap-2">
                <i class="fa-solid fa-folder-open text-slate-600 text-xs"></i>
                <p class="text-[11px] text-slate-500">Chưa có file <code>.bin</code> nào. Kéo thả file vào đây hoặc bấm "Tải lại mặc định".</p>
            </div>`;
        btnProgram.disabled = true;
        return;
    }

    container.innerHTML = `
        <div class="flex items-center justify-between px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs gap-2">
            <div class="flex items-center space-x-2.5 overflow-hidden">
                <span class="p-1.5 rounded-md bg-cyan-500/10 text-cyan-400 font-mono text-xs font-bold"><i class="fa-solid fa-file-code"></i></span>
                <div class="truncate">
                    <p class="font-medium text-slate-200 truncate text-[11px]">${singleFile.file.name}</p>
                    <p class="text-[10px] text-slate-500 font-mono">${(singleFile.file.size / 1024).toFixed(1)} KB (${(singleFile.file.size / (1024*1024)).toFixed(2)} MB)</p>
                </div>
            </div>

            <div class="flex items-center space-x-2 shrink-0">
                <div class="flex items-center space-x-1">
                    <span class="text-slate-500 text-[10px] font-mono">Offset:</span>
                    <input type="text" value="${singleFile.offset}" onchange="updateSingleFileOffset(this.value)" class="w-16 bg-slate-950 border border-slate-700 rounded px-1.5 py-0.5 font-mono text-cyan-400 text-[11px] focus:outline-none focus:border-cyan-500 text-center">
                </div>
                <button onclick="clearSingleFile()" class="p-1 text-slate-500 hover:text-red-400 transition-colors" title="Xóa file">
                    <i class="fa-solid fa-trash-can"></i>
                </button>
            </div>
        </div>
    `;

    if (esploader) {
        btnProgram.disabled = false;
    }
};

window.updateSingleFileOffset = function(val) {
    if (singleFile) {
        singleFile.offset = val;
    }
};

window.clearSingleFile = function() {
    singleFile = null;
    renderSingleFileUI();
};

window.applyOffsetPreset = function(preset) {
    if (singleFile) {
        singleFile.offset = preset;
        renderSingleFileUI();
    }
};

function updateDeviceUI(connected, info = {}) {
    if (connected) {
        connStatusTag.className = "text-[10px] font-mono font-medium px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20";
        connStatusTag.innerText = "CONNECTED";

        btnConnect.classList.add('hidden');
        connectedControls.classList.remove('hidden');

        document.getElementById('spec-chip').innerText = info.chipName || "ESP Device";
        document.getElementById('spec-model').innerText = info.model || "--";
        document.getElementById('spec-cores').innerText = info.cores || "--";
        document.getElementById('spec-mac').innerText = info.macAddr || "Ready";
        document.getElementById('spec-flash').innerText = info.flashSize || "--";
        document.getElementById('spec-features').innerText = info.features || "--";
        document.getElementById('spec-xtal').innerText = info.xtal || "--";

        btnErase.disabled = false;
        if (singleFile) btnProgram.disabled = false;

    } else {
        connStatusTag.className = "text-[10px] font-mono font-medium px-2 py-0.5 rounded bg-slate-800 text-slate-400 border border-slate-700";
        connStatusTag.innerText = "DISCONNECTED";

        btnConnect.classList.remove('hidden');
        connectedControls.classList.add('hidden');

        document.getElementById('spec-chip').innerText = "Chưa kết nối";
        document.getElementById('spec-model').innerText = "--";
        document.getElementById('spec-cores').innerText = "--";
        document.getElementById('spec-mac').innerText = "--";
        document.getElementById('spec-flash').innerText = "--";
        document.getElementById('spec-features').innerText = "--";
        document.getElementById('spec-xtal').innerText = "--";

        btnErase.disabled = true;
        btnProgram.disabled = true;
    }
}

function appendFlasherLog(msg, type = 'info') {
    const logBox = document.getElementById('flasher-log');
    const div = document.createElement('div');
    
    if (type === 'error') div.className = "text-red-400 font-semibold";
    else if (type === 'success') div.className = "text-emerald-400 font-semibold";
    else if (type === 'warn') div.className = "text-amber-400";
    else if (type === 'system') div.className = "text-slate-400 italic";
    else div.className = "text-slate-300";

    div.innerText = msg;
    logBox.appendChild(div);
    logBox.scrollTop = logBox.scrollHeight;
}

window.clearFlasherLog = function() {
    document.getElementById('flasher-log').innerHTML = `<div class="text-slate-500 italic">[SYSTEM] Log cleared.</div>`;
};

// ================= SERIAL MONITOR =================
const btnTermConnect = document.getElementById('btn-term-connect');
const btnTermReset = document.getElementById('btn-term-reset');
const btnTermSend = document.getElementById('btn-term-send');
const termInput = document.getElementById('term-input');
const termScreen = document.getElementById('terminal-screen');

btnTermConnect.addEventListener('click', async () => {
    if (isTermConnected) {
        await disconnectSerialMonitor();
    } else {
        await connectSerialMonitor();
    }
});

async function connectSerialMonitor() {
    try {
        if (esploader) {
            await disconnectDevice();
        }

        termPort = await navigator.serial.requestPort();
        const baud = parseInt(document.getElementById('term-baud-select').value);
        
        await termPort.open({ baudRate: baud });
        isTermConnected = true;

        btnTermConnect.className = "px-3 py-1.5 rounded-lg bg-red-500 hover:bg-red-400 text-slate-950 font-semibold text-xs transition-colors flex items-center gap-1.5";
        btnTermConnect.innerHTML = `<i class="fa-solid fa-plug-circle-xmark"></i> Đóng Cổng Serial`;

        appendTerminalLog("[SYSTEM] Đã mở cổng Serial Monitor thành công.", 'system');
        readSerialLoop();

    } catch (err) {
        appendTerminalLog(`[ERROR] Không thể mở cổng Serial: ${err.message}`, 'error');
    }
}

async function disconnectSerialMonitor() {
    isTermConnected = false;
    try {
        if (termReader) {
            await termReader.cancel();
        }
        if (termPort) {
            await termPort.close();
        }
    } catch (e) {
        console.error(e);
    }

    termPort = null;
    termReader = null;
    termWriter = null;

    btnTermConnect.className = "px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs transition-colors flex items-center gap-1.5";
    btnTermConnect.innerHTML = `<i class="fa-solid fa-plug"></i> Mở Cổng Serial`;
    appendTerminalLog("[SYSTEM] Đã ngắt kết nối Serial Monitor.", 'system');
}

async function readSerialLoop() {
    const textDecoder = new TextDecoderStream();
    termPort.readable.pipeTo(textDecoder.writable);
    termReader = textDecoder.readable.getReader();

    try {
        while (isTermConnected) {
            const { value, done } = await termReader.read();
            if (done) break;
            if (value) {
                appendTerminalText(value);
            }
        }
    } catch (error) {
        console.error(error);
    } finally {
        termReader.releaseLock();
    }
}

btnTermSend.addEventListener('click', async () => {
    if (!termPort || !isTermConnected) {
        alert("Vui lòng mở cổng Serial Monitor trước khi gửi lệnh!");
        return;
    }

    const text = termInput.value;
    const lineEnding = document.getElementById('term-line-ending').value.replace('\\r', '\r').replace('\\n', '\n');
    const dataToSend = text + lineEnding;

    const textEncoder = new TextEncoderStream();
    textEncoder.readable.pipeTo(termPort.writable);
    termWriter = textEncoder.writable.getWriter();

    await termWriter.write(dataToSend);
    termWriter.releaseLock();

    appendTerminalLog(`> ${text}`, 'sent');
    termInput.value = '';
});

termInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
        btnTermSend.click();
    }
});

btnTermReset.addEventListener('click', async () => {
    if (termPort && isTermConnected) {
        try {
            await termPort.setSignals({ dataTerminalReady: false, requestToSend: true });
            await new Promise(r => setTimeout(r, 100));
            await termPort.setSignals({ dataTerminalReady: false, requestToSend: false });
            appendTerminalLog("[SYSTEM] Đã gửi xung Reset đến Board.", 'system');
        } catch (e) {
            appendTerminalLog(`[ERROR] Lỗi Reset Board: ${e.message}`, 'error');
        }
    }
});

function appendTerminalText(text) {
    const autoScroll = document.getElementById('autoscroll-check').checked;
    const span = document.createElement('span');
    span.innerText = text;
    termScreen.appendChild(span);
    if (autoScroll) termScreen.scrollTop = termScreen.scrollHeight;
}

function appendTerminalLog(msg, type = 'info') {
    const autoScroll = document.getElementById('autoscroll-check').checked;
    const div = document.createElement('div');
    
    if (type === 'error') div.className = "text-red-400 font-semibold";
    else if (type === 'sent') div.className = "text-cyan-400 font-mono";
    else if (type === 'system') div.className = "text-slate-500 italic";
    else div.className = "text-slate-300";

    div.innerText = msg;
    termScreen.appendChild(div);
    if (autoScroll) termScreen.scrollTop = termScreen.scrollHeight;
}

window.clearTerminal = function() {
    termScreen.innerHTML = `<div class="text-slate-500 italic">[SYSTEM] Terminal log cleared.</div>`;
};
