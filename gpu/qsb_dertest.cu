#include <cstdio>
#include <cstdint>
#include <cstring>
#include <vector>
#include "qsb_common.cuh"
__global__ void t(const uint32_t* in, uint8_t* out, uint32_t n) {
  uint32_t i = blockIdx.x * blockDim.x + threadIdx.x;
  if (i < n) out[i] = isDer(in + 5 * i) ? 1 : 0;
}
int main(int argc, char** argv) {
  FILE* f = fopen(argv[1], "rb");
  std::vector<uint8_t> raw;
  uint8_t buf[20];
  while (fread(buf, 1, 20, f) == 20) raw.insert(raw.end(), buf, buf + 20);
  fclose(f);
  uint32_t n = raw.size() / 20;
  std::vector<uint32_t> w(5 * n);
  memcpy(w.data(), raw.data(), raw.size());
  uint32_t* d; uint8_t* o;
  cudaMalloc(&d, w.size() * 4); cudaMemcpy(d, w.data(), w.size() * 4, cudaMemcpyHostToDevice);
  cudaMalloc(&o, n);
  t<<<(n + 127) / 128, 128>>>(d, o, n);
  std::vector<uint8_t> res(n);
  cudaMemcpy(res.data(), o, n, cudaMemcpyDeviceToHost);
  for (uint32_t i = 0; i < n; i++) putchar('0' + res[i]);
  putchar('\n');
  return 0;
}
