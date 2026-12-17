#pragma once

#include "libchiaking/chiaki_ng.hpp"
#include "libchiaking/platform/runtime/threading.hpp"

#include "libchiaking/testing/in_memory_credential_store.hpp"
#include "libchiaking/testing/in_memory_console_store.hpp"
#include "libchiaking/testing/in_memory_record_store.hpp"

#include <span>
#include <vector>

namespace peasyo_coop {

/*
 * V11.6 - Isolated, temporary native runtime stores.
 *
 * No credentials are loaded from PeaSyo4Desk.
 * No disk files are created.
 * No PS4 pairing information is imported.
 *
 * Persistent encrypted stores are required for production.
 */

class EmptyDatacenterStore final
    : public libchiaking::play::DatacenterStore {
 public:
  using Generation =
      libchiaking::catalog::ServiceGeneration;
  using Measurement =
      libchiaking::play::DatacenterMeasurement;

  auto load(Generation)
      -> libchiaking::Expected<
          std::vector<Measurement>, Error> override {
    return std::vector<Measurement>{};
  }

  auto save(
      Generation,
      std::span<const Measurement>)
      -> libchiaking::Expected<void, Error> override {
    return {};
  }
};

class RuntimeStores {
 public:
  libchiaking::platform::DefaultThreadingProvider threading;

  libchiaking::testing::InMemoryCredentialStore
      credentials{threading};

  libchiaking::testing::InMemoryConsoleStore
      consoles{threading};

  libchiaking::testing::InMemoryRecordStore
      records{threading};

  EmptyDatacenterStore datacenters;

  RuntimeStores() = default;

  RuntimeStores(const RuntimeStores&) = delete;
  RuntimeStores& operator=(const RuntimeStores&) = delete;

  auto open() {
    return libchiaking::ChiakiNg::open(
        libchiaking::ChiakiNg::Stores{
            credentials,
            consoles,
            datacenters,
            nullptr,
            records
        });
  }
};

}  // namespace peasyo_coop
